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
