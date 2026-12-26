// Integration QA: campaign scheduling, notifications, lead enrichment.
// Needs a throwaway Postgres whose name ends in "_test". Skipped otherwise.
const test = require("node:test");
const assert = require("node:assert");
const enabled = process.env.RUN_INTEGRATION === "1" && /_test(\?|$)/.test(process.env.DATABASE_URL || "");

test("integration QA", { skip: !enabled && "set RUN_INTEGRATION=1 and a *_test database" }, async (t) => {
  process.env.JWT_SECRET ||= "qa-secret";
  process.env.ENRICH_DAILY_LIMIT = "1";
  for (const k of ["SMTP_USER", "SMTP_PASS", "EMAIL_USER", "EMAIL_PASS", "GEMINI_API_KEY"]) process.env[k] = "";
  const jwt = require("jsonwebtoken");
  const email = require("../services/emailService");
  email.send = async () => false;
  email.sendCampaignEmail = async () => false;
  const app = require("../app");
  const { prisma } = require("../config/postgres");
  const enrich = require("../services/leadEnrichmentService");
  enrich.enrichLeadRecord = async () => ({ fieldUpdates: {}, enrichmentPayload: { enrichedAt: new Date().toISOString(), sources: {}, verification: {} } });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const stamp = Date.now();
  const mk = async (n) => {
    const org = await prisma.organization.create({ data: { name: n, slug: `${n}-${stamp}` } });
    const user = await prisma.user.create({ data: { name: n, email: `${n}-${stamp}@qa.test`, password: "x", role: "OWNER", organizationId: org.id } });
    return { org, user, token: jwt.sign({ id: user.id }, process.env.JWT_SECRET) };
  };
  const a = await mk("qa-a"), b = await mk("qa-b");
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { authorization: `Bearer ${who.token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const lead = (n, org = a.org) => prisma.lead.create({ data: { name: n, email: `${n}-${stamp}@corp.test`, orgId: org.id, status: "contacted" } });
  const campaign = (name, conditions) => prisma.workflow.create({ data: { name, orgId: a.org.id, userId: a.user.id, trigger: "SCHEDULED_TIME", active: false, actions: [], conditions } });
  const get = (id) => prisma.workflow.findUnique({ where: { id } });
  const l1 = await lead("l1"), l2 = await lead("l2");
  const future = new Date(Date.now() + 3600e3).toISOString(), past = new Date(Date.now() - 3600e3).toISOString();

  await t.test("saving a new CRM lead fires active notification-only workflows exactly once", async () => {
    const actor = await mk("qa-workflow");
    const configured = {
      orgId: actor.org.id, userId: actor.user.id, trigger: "LEAD_CREATED",
      active: true, actions: [{ type: "NOTIFY_USER", userId: String(actor.user.id), message: "Automatic lead alert" }],
    };
    const valid = await prisma.workflow.create({ data: { ...configured, name: "Automatic workflow" } });
    const skipOtherOrg = await prisma.workflow.create({ data: {
      ...configured, orgId: b.org.id, userId: b.user.id, name: "Different tenant",
    } });
    const skipPaused = await prisma.workflow.create({ data: {
      ...configured, active: false, name: "Paused",
    } });
    const skipCondition = await prisma.workflow.create({ data: {
      ...configured, conditions: { status: "closed" }, name: "Filtered",
    } });
    const skipMixed = await prisma.workflow.create({ data: {
      ...configured, actions: [...configured.actions, { type: "CREATE_TASK", title: "Must not run" }], name: "Mixed",
    } });
    const skipRecipient = await prisma.workflow.create({ data: {
      ...configured, actions: [{ type: "NOTIFY_USER", userId: b.user.id }], name: "Out-of-tenant recipient",
    } });
    const muted = await prisma.user.create({ data: {
      name: "Muted member", email: `muted-${stamp}@qa.test`, password: "x", role: "MEMBER", organizationId: actor.org.id,
    } });
    await prisma.notificationPreference.create({ data: {
      userId: muted.id, orgId: actor.org.id, category: "system", channel: "in_app", enabled: false,
    } });
    const skipMuted = await prisma.workflow.create({ data: {
      ...configured, actions: [{ type: "NOTIFY_USER", userId: muted.id }], name: "Muted recipient",
    } });

    const input = { name: "Automatic workflow QA", email: `workflow-trigger-${stamp}@qa.test`, status: "contacted" };
    const first = await call(actor, "POST", "/leads", input);
    assert.equal(first.status, 201);
    const leadId = first.body.data.id;
    const duplicate = await call(actor, "POST", "/leads", input);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.data.id, leadId);
    const details = await call(actor, "GET", `/workflows/${valid.id}`);
    assert.equal(details.body.data.runCount, 1);
    assert.equal(details.body.data.runs.length, 1);
    assert.equal(details.body.data.runs[0].entityId, leadId);
    assert.deepEqual(details.body.data.runs[0].log, [{ action: "NOTIFY_USER", status: "ok" }]);

    const automatic = await prisma.notification.findMany({ where: { type: "WORKFLOW", link: `/leads/${leadId}` } });
    assert.equal(automatic.length, 1);
    assert.equal(automatic[0].orgId, actor.org.id);
    assert.equal(automatic[0].userId, actor.user.id);
    assert.equal(automatic[0].message, "Automatic lead alert");
    assert.notEqual(automatic[0].eventKey, null);
    const now = Date.now();
    while (!(await prisma.notification.findFirst({ where: {
      orgId: actor.org.id, userId: actor.user.id, type: "LEAD_CREATED", link: `/app/leads/${leadId}`,
    } }))) {
      assert.ok(Date.now() - now < 4000, "Expected the original lead-created alert to remain");
      await new Promise(r => setTimeout(r, 60));
    }
    assert.equal(await prisma.workflowRun.count({
      where: { workflowId: { in: [skipOtherOrg.id, skipPaused.id, skipCondition.id, skipMixed.id] }, entityId: leadId },
    }), 0);
    for (const wf of [skipRecipient, skipMuted]) {
      const run = await prisma.workflowRun.findFirstOrThrow({ where: { workflowId: wf.id, entityId: leadId } });
      assert.equal(run.log[0].status, "skipped");
    }
    assert.equal(await prisma.activity.count({ where: { orgId: actor.org.id, title: "Must not run" } }), 0);

    // Race two deliveries for a newly persisted fixture, independently of the
    // HTTP duplicate-email early return. The transaction must permit one run.
    const isolated = await prisma.lead.create({ data: {
      orgId: actor.org.id, addedById: actor.user.id, name: "Concurrent workflow QA",
      email: `workflow-race-${stamp}@qa.test`, status: "contacted",
    } });
    const { notifyNewLeadWorkflows } = require("../services/leadCreatedWorkflows");
    const event = { orgId: actor.org.id, actorId: actor.user.id, leadId: isolated.id };
    await Promise.all([notifyNewLeadWorkflows(event), notifyNewLeadWorkflows(event)]);
    assert.equal(await prisma.workflowRun.count({ where: { workflowId: valid.id, entityId: isolated.id } }), 1);
    assert.equal(await prisma.notification.count({ where: { orgId: actor.org.id, type: "WORKFLOW", link: `/leads/${isolated.id}` } }), 1);
    assert.equal((await get(valid.id)).runCount, 2);
  });

  await t.test("schedule: future launch waits, past launch rejected", async () => {
    const c = await campaign("f", { status: "draft", schedule: future });
    assert.equal((await call(a, "POST", `/campaigns/${c.id}/launch`)).status, 200);
    assert.equal((await get(c.id)).conditions.status, "scheduled");
    const p = await campaign("p", { status: "draft", schedule: past });
    assert.equal((await call(a, "POST", `/campaigns/${p.id}/launch`)).status, 400);
  });
  await t.test("schedule: editing to a past time is rejected", async () => {
    const c = await campaign("edit", { status: "draft" });
    assert.equal((await call(a, "PATCH", `/campaigns/${c.id}`, { schedule: past })).status, 400);
  });
  await t.test("schedule: other org cannot launch", async () => {
    const c = await campaign("x", { status: "draft", schedule: future });
    assert.equal((await call(b, "POST", `/campaigns/${c.id}/launch`)).status, 404);
  });
  await t.test("schedule: scheduler activates a due campaign once", async () => {
    const c = await campaign("due", { status: "scheduled", schedule: new Date(Date.now() + 1000).toISOString() });
    const later = await campaign("later", { status: "scheduled", schedule: future });
    require("../jobs/followupJob").start();
    await new Promise((r) => setTimeout(r, 12000));
    assert.equal((await get(c.id)).conditions.status, "running");
    assert.equal((await get(later.id)).conditions.status, "scheduled");
    const seq = await prisma.sequence.findMany({ where: { orgId: a.org.id, name: "Campaign: due" } });
    assert.equal(seq.length, 1);
  });
  await t.test("schedule: concurrent activation makes one sequence", async () => {
    const { activateCampaign } = require("../controllers/campaignController");
    const c = await campaign("race", { status: "draft", schedule: future });
    await Promise.allSettled([1, 2].map(() => activateCampaign({ campaign: c, orgId: a.org.id, userId: a.user.id })));
    assert.equal(await prisma.sequence.count({ where: { orgId: a.org.id, name: "Campaign: race" } }), 1);
  });

  await t.test("notifications: list, read, read all, delete are per user", async () => {
    assert.equal((await call(a, "POST", "/notifications/broadcast", { message: "hi" })).status, 200);
    const item = (await prisma.notification.findFirst({ where: { userId: a.user.id, message: "hi" } }));
    assert.equal((await call(b, "PATCH", `/notifications/${item.id}/read`)).status, 404);
    assert.equal((await call(b, "DELETE", `/notifications/${item.id}`)).status, 404);
    assert.equal((await call(a, "PATCH", `/notifications/${item.id}/read`)).status, 200);
    assert.equal((await call(a, "PATCH", "/notifications/read-all")).status, 200);
    assert.equal((await call(a, "DELETE", `/notifications/${item.id}`)).status, 200);
  });
  await t.test("notifications: broadcast cannot reach another org", async () => {
    await call(a, "POST", "/notifications/broadcast", { userIds: [b.user.id], message: "cross-org" });
    assert.equal(await prisma.notification.count({ where: { userId: b.user.id, message: "cross-org" } }), 0);
  });
  await t.test("notifications: bad input is not a 500", async () => {
    assert.ok((await call(a, "GET", "/notifications?limit=abc")).status < 500);
    assert.ok((await call(a, "PATCH", "/notifications/abc/read")).status < 500);
  });

  const waitForEnrichmentAlert = async (who, jobId, leadId) => {
    const due = Date.now() + 10000;
    while (Date.now() < due) {
      const job = await prisma.leadEnrichmentJob.findUnique({ where: { id: jobId } });
      assert.notEqual(job?.status, "FAILED");
      const notes = await prisma.notification.findMany({
        where: { orgId: who.org.id, userId: who.user.id, type: "LEAD_ENRICHED", link: `/leads/${leadId}` },
      });
      if (job?.status === "COMPLETED" && notes.length) {
        assert.equal(notes.length, 1);
        assert.equal(notes[0].metadata.jobId, jobId);
        assert.equal(notes[0].is_read, false);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail("Background enrichment and its notification did not complete");
  };

  await t.test("enrich: other org gets 404, worker notifies, daily limit holds", async () => {
    assert.equal((await call(b, "POST", `/leads/${l1.id}/enrich`)).status, 404);
    const started = await call(a, "POST", `/leads/${l1.id}/enrich`);
    assert.equal(started.status, 202);
    const jobId = started.body.data.jobId;
    await waitForEnrichmentAlert(a, jobId, l1.id);
    assert.equal((await call(a, "POST", `/leads/${l2.id}/enrich`)).status, 429);
  });
  await t.test("enrich: parallel requests in a fresh organization respect daily limit", async () => {
    const c = await mk("qa-c");
    const leads = await Promise.all([lead("c1", c.org), lead("c2", c.org)]);
    const res = await Promise.all(leads.map((l) => call(c, "POST", `/leads/${l.id}/enrich`)));
    assert.deepEqual(res.map((r) => r.status).sort(), [202, 429]);
    const accepted = res.find((r) => r.status === 202).body.data;
    await waitForEnrichmentAlert(c, accepted.jobId, accepted.leadId);
  });

  server.close();
  await prisma.$disconnect();
  setTimeout(() => process.exit(), 500).unref();
});
