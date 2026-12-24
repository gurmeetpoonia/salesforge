const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../config/postgres");
const emailService = require("../services/emailService");
const originalSendCampaignEmail = emailService.sendCampaignEmail;
let stubSendCampaignEmail = async () => {
  throw new Error("Unexpected real sendCampaignEmail call during unit test");
};
emailService.sendCampaignEmail = (...args) => stubSendCampaignEmail(...args);

const {
  resolveCampaignSchedule,
  resolveStepTime,
  computeNextStepRunAt,
  listScheduleSlots,
} = require("../utils/campaignSchedule");
const {
  checkCampaignSendEligibility,
  filterEligibleCampaignLeads,
} = require("../services/suppressionService");
const campaignController = require("../controllers/campaignController");
const { tasks } = require("../jobs/followupJob");

test.after(() => {
  emailService.sendCampaignEmail = originalSendCampaignEmail;
});

const runController = (fn, req) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        done({ err: null, res: this });
        return this;
      },
    };
    Promise.resolve(fn(req, res, (err) => done({ err, res }))).catch((err) =>
      done({ err, res })
    );
  });

test("resolveCampaignSchedule resolves morning, afternoon, and evening slots with timezone offset", () => {
  const slots = listScheduleSlots();
  assert.deepEqual(
    slots.map((s) => s.id),
    ["morning", "afternoon", "evening", "custom"]
  );

  // IST = UTC+5:30 -> getTimezoneOffset() === -330
  const morning = resolveCampaignSchedule({
    scheduleSlot: "morning",
    scheduleDate: "2026-12-25",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(morning.scheduleSlot, "morning");
  assert.equal(morning.scheduleTime, "09:00");
  assert.equal(morning.schedule, "2026-12-25T03:30:00.000Z");

  const afternoon = resolveCampaignSchedule({
    scheduleSlot: "afternoon",
    scheduleDate: "2026-12-25",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(afternoon.scheduleSlot, "afternoon");
  assert.equal(afternoon.scheduleTime, "14:00");
  assert.equal(afternoon.schedule, "2026-12-25T08:30:00.000Z");

  const evening = resolveCampaignSchedule({
    scheduleSlot: "evening",
    scheduleDate: "2026-12-25",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(evening.scheduleSlot, "evening");
  assert.equal(evening.scheduleTime, "18:00");
  assert.equal(evening.schedule, "2026-12-25T12:30:00.000Z");
});

test("resolveCampaignSchedule rolls past time slots to tomorrow when scheduleDate is omitted", () => {
  const now = new Date("2026-12-23T13:30:00.000Z");
  const nextMorning = resolveCampaignSchedule({
    scheduleSlot: "morning",
    timezoneOffsetMinutes: -330,
    now,
  });
  assert.equal(nextMorning.schedule, "2026-12-24T03:30:00.000Z");
  assert.equal(nextMorning.scheduleSlot, "morning");

  const earlierNow = new Date("2026-12-23T04:30:00.000Z");
  const sameDayAfternoon = resolveCampaignSchedule({
    scheduleSlot: "afternoon",
    timezoneOffsetMinutes: -330,
    now: earlierNow,
  });
  assert.equal(sameDayAfternoon.schedule, "2026-12-23T08:30:00.000Z");
});

test("resolveCampaignSchedule supports exact custom date/time and rejects invalid slots", () => {
  const exact = resolveCampaignSchedule({
    schedule: "2026-12-26T11:45:00.000Z",
    timezoneOffsetMinutes: 0,
  });
  assert.equal(exact.scheduleSlot, "custom");
  assert.equal(exact.schedule, "2026-12-26T11:45:00.000Z");
  assert.equal(exact.scheduleTime, "11:45");

  assert.throws(
    () => resolveCampaignSchedule({ scheduleSlot: "midnight" }),
    /Invalid schedule slot/
  );
  assert.throws(
    () => resolveCampaignSchedule({ scheduleSlot: "custom" }),
    /valid campaign schedule/i
  );

  assert.deepEqual(resolveStepTime({ day: 2 }, "evening"), { hours: 18, minutes: 0 });
  assert.deepEqual(resolveStepTime({ day: 2, time: "10:15" }, "evening"), { hours: 10, minutes: 15 });
});

test("campaignController.create persists morning/afternoon/evening slot metadata", async () => {
  const origCreate = prisma.workflow.create;
  const origAudit = prisma.auditLog.create;
  let captured = null;

  prisma.workflow.create = async ({ data }) => {
    captured = data;
    return { id: 501, ...data };
  };
  prisma.auditLog.create = async () => ({});

  try {
    const res = await runController(campaignController.create, {
      orgId: 10,
      user: { id: 2 },
      body: {
        name: "Evening Outreach",
        scheduleSlot: "evening",
        scheduleDate: "2026-12-28",
        timezoneOffsetMinutes: -330,
        audience: { type: "all" },
      },
    });

    assert.equal(res.err, null);
    assert.equal(captured.active, false);
    assert.equal(captured.conditions.status, "scheduled");
    assert.equal(captured.conditions.scheduleSlot, "evening");
    assert.equal(captured.conditions.scheduleTime, "18:00");
    assert.equal(captured.conditions.schedule, "2026-12-28T12:30:00.000Z");
    assert.equal(captured.conditions.timezoneOffsetMinutes, -330);
    assert.equal(captured.conditions.steps[0].time, "18:00");
  } finally {
    prisma.workflow.create = origCreate;
    prisma.auditLog.create = origAudit;
  }
});

test("checkCampaignSendEligibility blocks unsubscribed, DNC, replied, and hard-bounced leads while allowing soft bounces", async () => {
  const origSupFind = prisma.suppression.findUnique;
  const origLeadFind = prisma.lead.findFirst;
  const origEventFindMany = prisma.emailEvent.findMany;

  try {
    prisma.suppression.findUnique = async () => ({ reason: "UNSUBSCRIBED" });
    prisma.lead.findFirst = async () => ({ id: 1, email: "u@example.com", doNotContact: false });
    prisma.emailEvent.findMany = async () => [];

    let check = await checkCampaignSendEligibility({ orgId: 1, email: "U@Example.com", leadId: 1 });
    assert.equal(check.eligible, false);
    assert.equal(check.reason, "UNSUBSCRIBED");
    assert.equal(check.enrollmentStatus, "STOPPED");

    prisma.suppression.findUnique = async () => null;
    prisma.lead.findFirst = async () => ({ id: 2, email: "dnc@example.com", doNotContact: true });
    check = await checkCampaignSendEligibility({
      orgId: 1,
      email: "dnc@example.com",
      leadId: 2,
      lead: { id: 2, email: "dnc@example.com", doNotContact: false },
      freshLeadCheck: true,
    });
    assert.equal(check.eligible, false);
    assert.equal(check.reason, "MANUAL_DNC");
    assert.equal(check.enrollmentStatus, "STOPPED");

    prisma.lead.findFirst = async () => ({ id: 3, email: "soft@example.com", doNotContact: false });
    prisma.emailEvent.findMany = async () => [
      { type: "BOUNCED", metadata: { bounceType: "soft" }, recipient: "soft@example.com" },
    ];
    check = await checkCampaignSendEligibility({ orgId: 1, email: "soft@example.com", leadId: 3 });
    assert.equal(check.eligible, true);

    prisma.emailEvent.findMany = async () => [
      { type: "BOUNCED", metadata: { bounceType: "soft" }, recipient: "replied@example.com" },
      { type: "REPLIED", metadata: {}, recipient: "REPLIED@Example.com" },
    ];
    check = await checkCampaignSendEligibility({ orgId: 1, email: "replied@example.com", leadId: 3 });
    assert.equal(check.eligible, false);
    assert.equal(check.reason, "REPLIED");
    assert.equal(check.enrollmentStatus, "REPLIED");

    prisma.emailEvent.findMany = async () => [
      { type: "BOUNCED", metadata: { bounceType: "hard" }, recipient: "hard@example.com" },
    ];
    check = await checkCampaignSendEligibility({ orgId: 1, email: "hard@example.com", leadId: 3 });
    assert.equal(check.eligible, false);
    assert.equal(check.reason, "BOUNCED");
    assert.equal(check.enrollmentStatus, "BOUNCED");
  } finally {
    prisma.suppression.findUnique = origSupFind;
    prisma.lead.findFirst = origLeadFind;
    prisma.emailEvent.findMany = origEventFindMany;
  }
});

test("checkCampaignSendEligibility blocks when a lead email changes to a suppressed alternate address", async () => {
  const origSupFind = prisma.suppression.findUnique;
  const origLeadFind = prisma.lead.findFirst;
  const origEventFindMany = prisma.emailEvent.findMany;

  prisma.suppression.findUnique = async ({ where }) =>
    where.orgId_email.email === "new-suppressed@acme.com" ? { reason: "COMPLAINT" } : null;
  prisma.lead.findFirst = async () => ({
    id: 7,
    email: "new-suppressed@acme.com",
    doNotContact: false,
  });
  prisma.emailEvent.findMany = async () => [];

  try {
    const check = await checkCampaignSendEligibility({
      orgId: 1,
      email: "old-clean@acme.com",
      leadId: 7,
      freshLeadCheck: true,
    });
    assert.equal(check.eligible, false);
    assert.equal(check.reason, "COMPLAINT");
    assert.equal(check.enrollmentStatus, "STOPPED");
  } finally {
    prisma.suppression.findUnique = origSupFind;
    prisma.lead.findFirst = origLeadFind;
    prisma.emailEvent.findMany = origEventFindMany;
  }
});

test("filterEligibleCampaignLeads excludes suppressed, DNC, and replied leads from audience preview", async () => {
  const origSupMany = prisma.suppression.findMany;
  const origLeadMany = prisma.lead.findMany;
  const origEventMany = prisma.emailEvent.findMany;

  prisma.suppression.findMany = async () => [
    { email: "unsub@acme.com", reason: "UNSUBSCRIBED" },
  ];
  prisma.lead.findMany = async () => [{ id: 2 }];
  prisma.emailEvent.findMany = async () => [
    { recipient: "Replied@Acme.com", type: "REPLIED", metadata: {} },
    { recipient: "ok@acme.com", type: "BOUNCED", metadata: { bounceType: "soft" } },
  ];

  try {
    const leads = [
      { id: 1, email: "unsub@acme.com" },
      { id: 2, email: "dnc@acme.com" },
      { id: 3, email: "replied@acme.com" },
      { id: 4, email: "ok@acme.com" },
    ];
    const { eligible, excluded } = await filterEligibleCampaignLeads(leads, 7);
    assert.deepEqual(
      eligible.map((l) => l.email),
      ["ok@acme.com"]
    );
    assert.equal(excluded.length, 3);
    assert.deepEqual(
      excluded.map((e) => e.reason),
      ["UNSUBSCRIBED", "MANUAL_DNC", "REPLIED"]
    );
  } finally {
    prisma.suppression.findMany = origSupMany;
    prisma.lead.findMany = origLeadMany;
    prisma.emailEvent.findMany = origEventMany;
  }
});

test("processSequenceEnrollments re-checks eligibility at exact send moment and skips leads who unsubscribe, reply, or hard-bounce after scheduling", async () => {
  const origUpdateMany = prisma.sequenceEnrollment.updateMany;
  const origFindMany = prisma.sequenceEnrollment.findMany;
  const origUpdate = prisma.sequenceEnrollment.update;
  const origSupFind = prisma.suppression.findUnique;
  const origLeadFind = prisma.lead.findFirst;
  const origEventFindMany = prisma.emailEvent.findMany;
  const origEventCreate = prisma.emailEvent.create;
  const origStub = stubSendCampaignEmail;

  const updates = [];
  let sendCalls = 0;
  let sentEventsCreated = 0;
  let batchServed = false;

  const leadEmails = new Map([
    [11, "unsub-later@acme.com"],
    [12, "dnc-later@acme.com"],
    [13, "replied-later@acme.com"],
    [14, "bounced-later@acme.com"],
  ]);

  const makeEnrollment = (id, email, leadId) => ({
    id,
    sequenceId: 99,
    leadId,
    email,
    status: "ACTIVE",
    currentStep: 0,
    retryCount: 0,
    steps: [{ day: 0, time: "09:00" }],
    startedAt: new Date(),
    nextRunAt: new Date(Date.now() - 1000),
    sequence: {
      orgId: 12,
      workflowId: 44,
      workflow: {
        id: 44,
        active: true,
        trigger: "SCHEDULED_TIME",
        name: "Scheduled Morning Campaign",
        description: "Test",
        conditions: { status: "running", audience: { type: "all" }, scheduleSlot: "morning" },
        actions: [{ type: "SEND_EMAIL", subject: "Hi", body: "Hello" }],
      },
    },
    lead: {
      id: leadId,
      name: "Lead " + leadId,
      email,
      doNotContact: false,
      status: "new",
      score: 50,
      tags: [],
    },
  });

  stubSendCampaignEmail = async () => {
    sendCalls += 1;
    return true;
  };
  prisma.sequenceEnrollment.updateMany = async (args) => {
    if (args?.where?.id) return { count: 1 };
    return { count: 0 };
  };
  prisma.sequenceEnrollment.findMany = async () => {
    if (batchServed) return [];
    batchServed = true;
    return [
      makeEnrollment(101, "unsub-later@acme.com", 11),
      makeEnrollment(102, "dnc-later@acme.com", 12),
      makeEnrollment(103, "replied-later@acme.com", 13),
      makeEnrollment(104, "bounced-later@acme.com", 14),
    ];
  };
  prisma.sequenceEnrollment.update = async ({ where, data }) => {
    updates.push({ id: where.id, status: data.status, nextRunAt: data.nextRunAt });
    return {};
  };
  prisma.suppression.findUnique = async ({ where }) =>
    where.orgId_email.email === "unsub-later@acme.com" ? { reason: "UNSUBSCRIBED" } : null;
  prisma.lead.findFirst = async ({ where }) => ({
    id: where.id,
    email: leadEmails.get(where.id),
    doNotContact: where.id === 12,
  });
  prisma.emailEvent.findMany = async ({ where }) => {
    const addrs = Array.isArray(where?.OR)
      ? where.OR.map((clause) => clause?.recipient?.equals)
      : [where?.recipient?.equals];
    if (addrs.includes("replied-later@acme.com")) {
      return [{ type: "REPLIED", metadata: {}, recipient: "replied-later@acme.com" }];
    }
    if (addrs.includes("bounced-later@acme.com")) {
      return [{ type: "BOUNCED", metadata: { bounceType: "hard" }, recipient: "bounced-later@acme.com" }];
    }
    return [];
  };
  prisma.emailEvent.create = async () => {
    sentEventsCreated += 1;
    return {};
  };

  try {
    await tasks.processSequenceEnrollments();

    assert.equal(sendCalls, 0, "sendCampaignEmail must not be called for ineligible leads");
    assert.equal(sentEventsCreated, 0, "No SENT events should be recorded for ineligible leads");
    assert.deepEqual(updates, [
      { id: 101, status: "STOPPED", nextRunAt: null },
      { id: 102, status: "STOPPED", nextRunAt: null },
      { id: 103, status: "REPLIED", nextRunAt: null },
      { id: 104, status: "BOUNCED", nextRunAt: null },
    ]);
  } finally {
    stubSendCampaignEmail = origStub;
    prisma.sequenceEnrollment.updateMany = origUpdateMany;
    prisma.sequenceEnrollment.findMany = origFindMany;
    prisma.sequenceEnrollment.update = origUpdate;
    prisma.suppression.findUnique = origSupFind;
    prisma.lead.findFirst = origLeadFind;
    prisma.emailEvent.findMany = origEventFindMany;
    prisma.emailEvent.create = origEventCreate;
  }
});
test("computeNextStepRunAt applies stored timezoneOffsetMinutes for preset slots across time zones and midnight boundaries", () => {
  // IST (UTC+5:30 -> offset -330): Morning 9:00 AM IST is 03:30 UTC, not 09:00 UTC.
  const istNext = computeNextStepRunAt({
    startedAt: "2026-12-25T03:30:00.000Z",
    step: { day: 2, scheduleSlot: "morning" },
    timezoneOffsetMinutes: -330,
  });
  assert.equal(istNext.toISOString(), "2026-12-27T03:30:00.000Z");

  // Midnight boundary: 2026-12-25T20:00Z is 2026-12-26 01:30 AM IST -> day + 1 is Dec 27 09:00 AM IST.
  const istMidnight = computeNextStepRunAt({
    startedAt: "2026-12-25T20:00:00.000Z",
    step: { day: 1 },
    fallbackSlot: "morning",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(istMidnight.toISOString(), "2026-12-27T03:30:00.000Z");

  // EST (UTC-5 -> offset +300): Afternoon 2:00 PM EST is 19:00 UTC.
  const estNext = computeNextStepRunAt({
    startedAt: "2026-12-25T14:00:00.000Z",
    step: { day: 1, scheduleSlot: "afternoon" },
    timezoneOffsetMinutes: 300,
  });
  assert.equal(estNext.toISOString(), "2026-12-26T19:00:00.000Z");

  // Custom slot with no explicit step.time keeps the campaign's original send time.
  const customNext = computeNextStepRunAt({
    startedAt: "2026-12-25T11:45:00.000Z",
    step: { day: 3 },
    fallbackSlot: "custom",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(customNext.toISOString(), "2026-12-28T11:45:00.000Z");
});

test("processSequenceEnrollments schedules follow-up preset slot using campaign timezoneOffsetMinutes", async () => {
  const origUpdateMany = prisma.sequenceEnrollment.updateMany;
  const origFindMany = prisma.sequenceEnrollment.findMany;
  const origUpdate = prisma.sequenceEnrollment.update;
  const origSupFind = prisma.suppression.findUnique;
  const origLeadFind = prisma.lead.findFirst;
  const origEventFindMany = prisma.emailEvent.findMany;
  const origEventCreate = prisma.emailEvent.create;
  const origStub = stubSendCampaignEmail;

  let batchServed = false;
  let capturedUpdate = null;

  stubSendCampaignEmail = async ({ onSent }) => {
    onSent?.({ subject: "Step 1", body: "Hello", smtpMessageId: "smtp-followup-1" });
    return true;
  };
  prisma.sequenceEnrollment.updateMany = async (args) => {
    if (args?.where?.id) return { count: 1 };
    return { count: 0 };
  };
  prisma.sequenceEnrollment.findMany = async () => {
    if (batchServed) return [];
    batchServed = true;
    return [
      {
        id: 201,
        sequenceId: 77,
        leadId: 21,
        email: "followup@acme.com",
        status: "ACTIVE",
        currentStep: 0,
        retryCount: 0,
        steps: [
          { day: 0, time: "09:00", scheduleSlot: "morning" },
          { day: 2, scheduleSlot: "morning" },
        ],
        startedAt: new Date("2026-12-25T03:30:00.000Z"),
        nextRunAt: new Date(Date.now() - 1000),
        sequence: {
          orgId: 12,
          workflowId: 55,
          workflow: {
            id: 55,
            active: true,
            trigger: "SCHEDULED_TIME",
            name: "IST Morning Sequence",
            description: "Test",
            conditions: {
              status: "running",
              audience: { type: "all" },
              scheduleSlot: "morning",
              timezoneOffsetMinutes: -330,
            },
            actions: [{ type: "SEND_EMAIL", subject: "Hi", body: "Hello" }],
          },
        },
        lead: {
          id: 21,
          name: "Followup Lead",
          email: "followup@acme.com",
          doNotContact: false,
          status: "new",
          score: 60,
          tags: [],
        },
      },
    ];
  };
  prisma.sequenceEnrollment.update = async ({ data }) => {
    capturedUpdate = data;
    return {};
  };
  prisma.suppression.findUnique = async () => null;
  prisma.lead.findFirst = async () => ({
    id: 21,
    email: "followup@acme.com",
    doNotContact: false,
  });
  prisma.emailEvent.findMany = async () => [];
  prisma.emailEvent.create = async () => ({});

  try {
    await tasks.processSequenceEnrollments();

    assert.ok(capturedUpdate, "Expected enrollment to advance to step 2");
    assert.equal(capturedUpdate.currentStep, 1);
    assert.equal(
      capturedUpdate.nextRunAt.toISOString(),
      "2026-12-27T03:30:00.000Z",
      "Morning 9:00 AM IST follow-up must schedule at 03:30Z, not 09:00Z"
    );
  } finally {
    stubSendCampaignEmail = origStub;
    prisma.sequenceEnrollment.updateMany = origUpdateMany;
    prisma.sequenceEnrollment.findMany = origFindMany;
    prisma.sequenceEnrollment.update = origUpdate;
    prisma.suppression.findUnique = origSupFind;
    prisma.lead.findFirst = origLeadFind;
    prisma.emailEvent.findMany = origEventFindMany;
    prisma.emailEvent.create = origEventCreate;
  }
});