const router = require("express").Router();
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const { permit } = require("../middleware/rbac");
const { prisma } = require("../config/postgres");
const { redisClient } = require("../config/redis");
const store = require("../utils/monitorStore");

router.use(protect, tenantScope, permit("OWNER", "ADMIN"));
const wrap = (fn) => (req, res, next) => fn(req, res).then((data) => res.json({ success: true, data })).catch(next);
const limit = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 1500))]);
const probe = async (name, fn) => {
  const start = Date.now();
  try { const note = await limit(fn()); return { name, status: note || "Healthy", ms: Date.now() - start }; }
  catch { return { name, status: "Down", ms: null }; }
};
const queue = () => require("../queues/findLeadsQueue").findLeadsQueue;

router.get("/summary", wrap(async (req) => {
  const since = Date.now() - 24 * 3600 * 1000;
  const rows = store.list(req.orgId).filter((e) => Date.parse(e.at) >= since);
  const errors = rows.filter((e) => e.level === "ERROR").length;
  const hours = {};
  for (const e of rows) {
    const h = (hours[e.at.slice(0, 16)] ||= { hour: e.at, requests: 0, errors: 0, total: 0 });
    h.requests += 1; h.total += e.ms; if (e.level === "ERROR") h.errors += 1;
  }
  let failedJobs = null;
  try { failedJobs = await limit(queue().getFailedCount()); } catch { /* queue unavailable */ }
  return {
    requests: rows.length,
    errorRate: rows.length ? +((errors / rows.length) * 100).toFixed(2) : null,
    successRate: rows.length ? +(100 - (errors / rows.length) * 100).toFixed(2) : null,
    responseMs: rows.length ? Math.round(rows.reduce((s, e) => s + e.ms, 0) / rows.length) : null,
    uptimeMinutes: Math.floor(process.uptime() / 60),
    failedJobs,
    series: Object.values(hours).map((h) => ({ hour: h.hour, requests: h.requests, errors: h.errors, ms: Math.round(h.total / h.requests) })),
  };
}));

router.get("/logs", wrap(async (req) => {
  const requests = store.list(req.orgId).filter((e) => e.method !== "GET" || e.level !== "INFO");
  const audit = await prisma.auditLog.findMany({
    where: { orgId: req.orgId }, orderBy: { createdAt: "desc" }, take: 100,
    include: { user: { select: { email: true } } },
  });
  return requests.map((e) => ({ at: e.at, level: e.level, user: e.user, action: `${e.method} ${e.path}`, details: `${e.status} in ${e.ms} ms ${e.message}` }))
    .concat(audit.map((a) => ({ at: a.createdAt.toISOString(), level: "INFO", user: a.user?.email || "System", action: a.action, details: `${a.entityType} ${a.entityId || ""}` })))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
}));

router.get("/errors", wrap(async (req) => store.list(req.orgId).filter((e) => e.level !== "INFO").reverse().slice(0, 200)));

router.patch("/errors/:id", wrap(async (req) => {
  const e = store.list(req.orgId).find((x) => x.id === Number(req.params.id));
  if (e) e.resolved = !e.resolved;
  return e || null;
}));

router.get("/health", wrap(async () => Promise.all([
  probe("PostgreSQL", async () => { await prisma.$queryRaw`SELECT 1`; }),
  probe("Redis", async () => { await redisClient.ping(); }),
  probe("Workers", async () => ((await queue().getWorkersCount()) ? "Healthy" : "No workers")),
  probe("Email provider", async () => (process.env.SMTP_HOST || process.env.EMAIL_USER ? "Configured" : "Not configured")),
])));

router.get("/replies", wrap(async (req) => {
  const events = await prisma.emailEvent.findMany({ where: { orgId: req.orgId }, orderBy: { createdAt: "desc" }, take: 2000 });
  const byRecipient = new Map();
  for (const e of events) {
    const m = byRecipient.get(e.recipient) || { recipient: e.recipient, subject: e.subject, at: e.createdAt, status: "Waiting" };
    if (e.type === "REPLIED") m.status = "Replied";
    else if (e.type === "BOUNCED" && m.status !== "Replied") m.status = "Bounced";
    m.subject ||= e.subject;
    byRecipient.set(e.recipient, m);
  }
  return [...byRecipient.values()];
}));

module.exports = router;
