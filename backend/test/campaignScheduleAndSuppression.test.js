process.env.UNSUBSCRIBE_SECRET = "campaign-schedule-unit-test-secret";
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resolveCampaignSchedule,
  computeNextStepRunAt,
  listScheduleSlots,
} = require("../utils/campaignSchedule");

const {
  checkCampaignSendEligibility,
  filterEligibleCampaignLeads,
  appendUnsubscribeFooter,
} = require("../services/suppressionService");

const { prisma } = require("../config/postgres");

test("listScheduleSlots returns morning, afternoon, evening, and custom options", () => {
  const slots = listScheduleSlots();
  const ids = slots.map((s) => s.id);
  assert.deepEqual(ids, ["morning", "afternoon", "evening", "custom"]);
});

test("resolveCampaignSchedule resolves morning, afternoon, evening slots with date and offset", () => {
  const morning = resolveCampaignSchedule({
    scheduleSlot: "morning",
    scheduleDate: "2026-12-30",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(morning.scheduleSlot, "morning");
  assert.equal(morning.scheduleTime, "09:00");
  assert.equal(morning.schedule, "2026-12-30T03:30:00.000Z");

  const afternoon = resolveCampaignSchedule({
    scheduleSlot: "afternoon",
    scheduleDate: "2026-12-30",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(afternoon.scheduleTime, "14:00");
  assert.equal(afternoon.schedule, "2026-12-30T08:30:00.000Z");

  const evening = resolveCampaignSchedule({
    scheduleSlot: "evening",
    scheduleDate: "2026-12-30",
    timezoneOffsetMinutes: -330,
  });
  assert.equal(evening.scheduleTime, "18:00");
  assert.equal(evening.schedule, "2026-12-30T12:30:00.000Z");
});

test("resolveCampaignSchedule rolls over to next day when today's slot has passed", () => {
  const now = new Date("2026-12-30T10:00:00.000Z");
  const resolved = resolveCampaignSchedule({
    scheduleSlot: "morning",
    timezoneOffsetMinutes: 0,
    now,
  });
  assert.equal(resolved.schedule, "2026-12-31T09:00:00.000Z");
});

test("resolveCampaignSchedule rejects invalid slots and missing custom timestamp", () => {
  assert.throws(() => resolveCampaignSchedule({ scheduleSlot: "midnight" }), /Invalid schedule slot/);
  assert.throws(() => resolveCampaignSchedule({ scheduleSlot: "custom" }), /valid campaign schedule/);
});

test("computeNextStepRunAt preserves preset slot local time across follow-up days", () => {
  const nextRun = computeNextStepRunAt({
    startedAt: "2026-12-30T03:30:00.000Z",
    step: { day: 2, scheduleSlot: "evening" },
    timezoneOffsetMinutes: -330,
  });
  assert.equal(nextRun.toISOString(), "2027-01-01T12:30:00.000Z");
});

test("checkCampaignSendEligibility blocks suppressed, DNC, bounced, and replied leads at send time", async () => {
  prisma.suppression = prisma.suppression || {};
  prisma.lead = prisma.lead || {};
  prisma.emailEvent = prisma.emailEvent || {};

  const origSuppressionFind = prisma.suppression.findUnique;
  const origLeadFind = prisma.lead.findFirst;
  const origEventFind = prisma.emailEvent.findMany;

  try {
    prisma.suppression.findUnique = async () => ({ reason: "UNSUBSCRIBED" });
    prisma.lead.findFirst = async () => ({ id: 1, email: "user@example.com", doNotContact: false });
    prisma.emailEvent.findMany = async () => [];

    const res1 = await checkCampaignSendEligibility({
      orgId: 1,
      email: "user@example.com",
      leadId: 1,
    });
    assert.equal(res1.eligible, false);
    assert.equal(res1.reason, "UNSUBSCRIBED");
    assert.equal(res1.enrollmentStatus, "STOPPED");

    prisma.suppression.findUnique = async () => null;
    prisma.lead.findFirst = async () => ({ id: 2, email: "dnc@example.com", doNotContact: true });

    const res2 = await checkCampaignSendEligibility({
      orgId: 1,
      email: "dnc@example.com",
      leadId: 2,
    });
    assert.equal(res2.eligible, false);
    assert.equal(res2.reason, "MANUAL_DNC");

    prisma.lead.findFirst = async () => ({ id: 3, email: "replied@example.com", doNotContact: false });
    prisma.emailEvent.findMany = async () => [{ type: "REPLIED", recipient: "replied@example.com" }];

    const res3 = await checkCampaignSendEligibility({
      orgId: 1,
      email: "replied@example.com",
      leadId: 3,
    });
    assert.equal(res3.eligible, false);
    assert.equal(res3.reason, "REPLIED");
    assert.equal(res3.enrollmentStatus, "REPLIED");

    prisma.emailEvent.findMany = async () => [
      { type: "BOUNCED", recipient: "soft@example.com", metadata: { bounceType: "soft" } },
    ];
    const res4 = await checkCampaignSendEligibility({
      orgId: 1,
      email: "soft@example.com",
      leadId: 4,
    });
    assert.equal(res4.eligible, true);
  } finally {
    prisma.suppression.findUnique = origSuppressionFind;
    prisma.lead.findFirst = origLeadFind;
    prisma.emailEvent.findMany = origEventFind;
  }
});

test("filterEligibleCampaignLeads excludes DNC leads and appendUnsubscribeFooter injects links", async () => {
  prisma.suppression = prisma.suppression || {};
  prisma.lead = prisma.lead || {};
  prisma.emailEvent = prisma.emailEvent || {};

  const origSupMany = prisma.suppression.findMany;
  const origLeadMany = prisma.lead.findMany;
  const origEventMany = prisma.emailEvent.findMany;

  try {
    prisma.suppression.findMany = async () => [{ email: "blocked@test.com", reason: "BOUNCED" }];
    prisma.lead.findMany = async () => [{ id: 10 }];
    prisma.emailEvent.findMany = async () => [];

    const { eligible, excluded } = await filterEligibleCampaignLeads(
      [
        { id: 10, email: "dnc@test.com", doNotContact: true },
        { id: 11, email: "blocked@test.com", doNotContact: false },
        { id: 12, email: "ok@test.com", doNotContact: false },
      ],
      1
    );

    assert.equal(eligible.length, 1);
    assert.equal(eligible[0].email, "ok@test.com");
    assert.equal(excluded.length, 2);

    const html = appendUnsubscribeFooter("<p>Hello</p>", { orgId: 1, email: "ok@test.com", leadId: 12 });
    assert.match(html, /\/unsubscribe\?token=/);
    assert.match(html, /\/report-spam\?token=/);
  } finally {
    prisma.suppression.findMany = origSupMany;
    prisma.lead.findMany = origLeadMany;
    prisma.emailEvent.findMany = origEventMany;
  }
});
