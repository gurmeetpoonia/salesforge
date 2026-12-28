const { prisma } = require("../config/postgres");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { messages, activity, performanceSummary } = require("../utils/monitoringSummary");

// Only the existing platform-admin route can select platform scope.
exports.platform = asyncHandler(async (_req, res) => snapshot(res, null));
exports.organization = asyncHandler(async (req, res) => {
  // tenantScope supplies the authorized organization. Never read it from the query.
  const orgId = req.orgId;
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    return res.status(403).json({ success: false, message: "Active organization required." });
  }
  return snapshot(res, orgId);
});

async function snapshot(res, orgId) {
  const platform = orgId === null;
  const scope = platform ? {} : { orgId };
  const runScope = platform ? {} : { workflow: { is: { orgId } } };
  res.set("Cache-Control", "private, no-store");
  const since = new Date(Date.now() - 86400000);
  const recent = { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 };
  const select = {
    id: true, action: true, entityType: true, createdAt: true, metadata: true,
    user: { select: { name: true } },
  };
  const failed = { OR: [{ error: { not: null } }, { status: { in: ["failed", "error"], mode: "insensitive" } }] };
  const [audit, actions, failures, counts, sent] = await Promise.allSettled([
    prisma.auditLog.findMany({ ...recent, select, where: scope }),
    // ActivityLog has no orgId. A user's current membership cannot scope historical records.
    platform ? prisma.activityLog.findMany({ ...recent, select }) : Promise.resolve([]),
    prisma.workflowRun.findMany({
      where: { ...runScope, startedAt: { gte: since }, ...failed },
      orderBy: { startedAt: "desc" }, take: 30,
      select: { id: true, workflowId: true, startedAt: true, status: true, entityType: true },
    }),
    prisma.$transaction([
      prisma.workflowRun.count({ where: { ...runScope, startedAt: { gte: since }, ...failed } }),
      prisma.workflowRun.count({ where: { ...runScope, startedAt: { gte: since }, error: null,
        status: { in: ["success", "succeeded", "completed"], mode: "insensitive" } } }),
    ]),
    prisma.emailEvent.findMany({
      ...recent, where: { ...scope, type: "SENT" },
      select: { id: true, createdAt: true, recipient: true, orgId: true, messageId: true },
    }),
  ]);
  let mail = null;
  if (sent.value) {
    const keys = sent.value.filter(s => s.messageId).map(s => ({
      messageId: s.messageId, orgId: s.orgId, recipient: s.recipient, createdAt: { gte: s.createdAt },
    }));
    try {
      const events = keys.length ? await prisma.emailEvent.findMany({
        where: { ...scope, OR: keys, type: { in: ["REPLIED", "BOUNCED"] } },
        select: { type: true, messageId: true, recipient: true, orgId: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }) : [];
      mail = messages(sent.value, events);
    } catch {
      // A failed lookup must never display every message as waiting.
      mail = null;
    }
  }
  return response.success(res, {
    scope: platform ? "platform" : "organization",
    health: platform ? undefined : { database: { status: audit.value ? "Operational" : "Unavailable" } },
    logs: activity(audit.value, actions.value),
    missing: [!audit.value && "AuditLog", !actions.value && "ActivityLog"].filter(Boolean),
    failures: failures.value ?? null, stats: performanceSummary(counts.value), mail,
    uptime: Math.floor(process.uptime()), at: new Date().toISOString(),
  });
}
