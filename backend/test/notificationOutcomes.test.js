const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const stub = (name, exports) => {
  const filename = require.resolve(name);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};
const prisma = {};
const bus = require("../services/eventBus");
const queueWorker = new EventEmitter();
const permanent = (message) => Object.assign(new Error(message), { name: "UnrecoverableError" });
let activate;
let provider;
stub("../config/postgres", { prisma });
stub("../config/redis", { bullmqConnection: {} });
stub("bullmq", {
  Queue: class {},
  Worker: class { constructor() { return queueWorker; } },
  UnrecoverableError: class extends Error {},
});
stub("../controllers/campaignController", { activateCampaign: (...args) => activate(...args) });
stub("../services/leadEnrichmentService", { enrichLeadRecord: (...args) => provider(...args) });
for (const [name, method] of [
  ["auditService", "recordAudit"], ["leadActivityService", "recordActivity"],
  ["usageService", "incrementUsage"], ["webhookService", "publish"],
]) stub("../services/" + name, { [method]: async () => {} });
stub("../services/emailService", {});
stub("../services/notificationService", {});
stub("../services/suppressionService", {});

const { activateDueCampaigns, reconcileCompletedCampaigns } = require("../jobs/followupJob");
const { processLeadEnrichmentJob } = require("../services/leadEnrichmentJobProcessor");
const { executeActions, trigger } = require("../controllers/workflowController");
require("../queues/leadEnrichmentQueue");
const onFailure = queueWorker.listeners("failed")[0];

let rows, timeline;
const tenant = { orgId: 2, userId: 7 };
test.beforeEach(() => {
  rows = [];
  timeline = [];
  prisma.user = {
    findFirst: async ({ where }) => where.id === tenant.userId && where.organizationId === tenant.orgId
      ? { id: tenant.userId } : null,
  };
  prisma.notificationPreference = { findFirst: async () => null };
  prisma.notification = {
    create: async ({ data }) => {
      if (data.eventKey && rows.some((row) => row.eventKey === data.eventKey)) {
        throw Object.assign(new Error("duplicate"), { code: "P2002" });
      }
      timeline.push("notification");
      const row = { ...data, id: rows.length + 1 };
      rows.push(row);
      return row;
    },
  };
});

test("failed enrichment notifies only after a terminal state is durably written", async () => {
  let jobState = "PROCESSING";
  prisma.leadEnrichmentJob = {
    updateMany: async ({ where, data }) => {
      assert.equal(where.id, 12);
      if (!where.status.in.includes(jobState)) return { count: 0 };
      timeline.push(data.status);
      jobState = data.status;
      return { count: 1 };
    },
    findFirst: async ({ where }) => {
      assert.deepEqual(where, { id: 12, status: "FAILED" });
      return { ...tenant, id: 12, leadId: 40 };
    },
  };
  const job = { data: { enrichmentJobId: 12, orgId: 500, userId: 600 }, opts: { attempts: 3 }, attemptsMade: 1 };
  await onFailure(job, new Error("retryable source failure"));
  assert.deepEqual(timeline, []);
  const error = permanent("raw source response");
  await onFailure(job, error);
  await onFailure(job, error);
  assert.deepEqual(timeline, ["FAILED", "notification"]);
  assert.equal(rows[0].type, "LEAD_ENRICHMENT_FAILED");
  assert.equal(rows[0].orgId, 2);
  assert.equal(rows[0].userId, 7);
  assert.equal(rows[0].link, "/leads/40");
  assert.ok(!JSON.stringify(rows).includes(error.message));
});

test("exhausted retry paths notify but do not overwrite a completed job", async () => {
  for (const initialState of ["COMPLETED", "PROCESSING"]) {
    prisma.leadEnrichmentJob = {
      updateMany: async ({ where }) => ({ count: Number(where.status.in.includes(initialState)) }),
      findFirst: async () => ({ ...tenant, id: 12, leadId: 40 }),
    };
    await onFailure({ data: { enrichmentJobId: 12 }, opts: { attempts: 3 }, attemptsMade: 3 },
      new Error("source failed"));
    assert.equal(rows.length, initialState === "COMPLETED" ? 0 : 1);
  }
});

test("completed enrichment saves results before alerting and recovers alert without re-enriching", async () => {
  for (const [jobId, partial] of [[12, true], [14, false]]) {
    const job = { ...tenant, id: jobId, leadId: 40, status: "QUEUED" };
    let providerCalls = 0;
    const fields = partial ? { companyName: "Example" } : {};
    provider = async () => {
      providerCalls++;
      return { fieldUpdates: fields, enrichmentPayload: {
        enrichedAt: new Date().toISOString(), verification: {},
        sources: { first: { configured: true, status: partial ? "error" : "not_found" },
          second: { configured: false, status: "unconfigured" } },
      } };
    };
    prisma.leadEnrichmentJob = {
      findUnique: async () => job,
      update: async ({ data }) => {
        if (data.status === "COMPLETED") timeline.push("COMPLETED");
        Object.assign(job, data);
      },
    };
    prisma.lead = {
      findFirst: async ({ where }) => {
        assert.deepEqual(where, { id: 40, orgId: 2 });
        return { id: 40, email: "fictional@example.test" };
      },
      update: async () => {},
    };
    const queued = { data: { enrichmentJobId: jobId }, updateProgress: async () => {} };
    await processLeadEnrichmentJob(queued);
    await processLeadEnrichmentJob(queued);
    assert.equal(providerCalls, 1);
    assert.equal(rows.at(-1).metadata.partial, partial);
    assert.equal(rows.at(-1).metadata.count, Object.keys(fields).length);
    assert.equal(rows.at(-1).type, "LEAD_ENRICHED");
  }
  assert.deepEqual(timeline, ["COMPLETED", "notification", "COMPLETED", "notification"]);
});

test("scheduled start and permanent error alert once; transient errors never alert", async () => {
  const campaign = { ...tenant, id: 9, name: "QA", conditions: {
    status: "scheduled", schedule: "2025-06-01T12:00:00.000Z",
  } };
  const seeded = [campaign, { ...campaign, id: 10 }, { ...campaign, id: 11 }];
  prisma.workflow = {
    findMany: async () => seeded,
    findFirst: async ({ where }) => seeded.find((row) => row.id === where.id),
    update: async ({ where, data }) => timeline.push([where.id, data.conditions?.status]),
  };
  activate = async ({ campaign: { id, conditions } }) => {
    if (id === 10) throw Object.assign(new Error("invalid schedule"), { statusCode: 400 });
    if (id === 11) throw new Error("network");
    return { alreadyRunning: false, scheduledAt: conditions.schedule, enrolled: 2, skipped: 3 };
  };
  await activateDueCampaigns();
  await activateDueCampaigns();
  assert.deepEqual(rows.map((r) => r.type), ["CAMPAIGN_ACTIVATED", "CAMPAIGN_ACTIVATION_FAILED"]);
  assert.equal(rows[0].link, "/campaigns?campaignId=9");
  assert.match(rows[0].message, /Enrolled 2; skipped 3/);
  assert.equal(rows[1].link, "/campaigns?campaignId=10");
  assert.deepEqual(timeline.slice(0, 4), ["notification", [10, "error"], "notification", [11, "scheduled"]]);
});

test("campaign terminal recipient outcomes use one existing completion alert", async () => {
  prisma.workflow = {
    findMany: async () => [{ ...tenant, id: 9, name: "QA",
      conditions: { status: "running" }, sequence: {
        id: 5, enrollments: ["COMPLETED", "FAILED", "BOUNCED", "STOPPED", "FAILED"].map((status) => ({ status })),
      } }],
    update: async () => {},
  };
  prisma.sequence = { update: async () => {} };
  await reconcileCompletedCampaigns();
  await reconcileCompletedCampaigns();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, "CAMPAIGN_COMPLETED");
  assert.match(rows[0].message, /2 failed, 1 bounced, 1 stopped/);
});

test("workflow notification is scoped, preference-aware, persisted before SSE and idempotent per run action", async () => {
  const off = bus.subscribe("user:7", () => timeline.push("sse"));
  const action = { type: "NOTIFY_USER", userId: "7", message: "QA event" };
  const context = { ...tenant, runId: 30, workflowId: 8, workflowName: "QA", leadId: 40 };
  try {
    for (const who of [77, 7]) {
      prisma.notificationPreference.findFirst = async ({ where }) => {
        assert.deepEqual(where.OR, [{ orgId: 2 }, { orgId: null }]);
        assert.equal(where.channel, "in_app");
        return { enabled: false };
      };
      assert.equal((await executeActions([{ ...action, userId: who }], context))[0].status, "skipped");
    }
    prisma.notificationPreference.findFirst = async () => null;
    assert.equal((await executeActions([action], context))[0].status, "ok");
    await executeActions([action], context);
    assert.deepEqual(timeline, ["notification", "sse"]);
    assert.equal(rows[0].orgId, 2);
    assert.equal(rows[0].link, "/leads/40");
    assert.equal(rows[0].metadata.workflowId, 8);
  } finally { off(); }
});

test("workflow trigger initializes required log and opens Workflows without a lead", async () => {
  prisma.workflow = {
    findMany: async () => [{ id: 8, name: "QA", actions: [{ type: "NOTIFY_USER", userId: 7 }] }],
    update: async () => {},
  };
  prisma.workflowRun = {
    create: async ({ data }) => {
      assert.deepEqual(data.log, []);
      return { id: 31 };
    },
    update: async ({ data }) => assert.equal(data.status, "completed"),
  };
  await trigger({ ...tenant, trigger: "DEAL_WON", entityType: "DEAL", entityId: 3 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link, "/workflows");
});
