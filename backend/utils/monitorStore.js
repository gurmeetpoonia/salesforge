// In-memory request log for the Monitoring module (last 2000 requests; clears on restart).
const entries = [];
let nextId = 1;
exports.record = (req, res, ms) => {
  const orgId = req.user?.organizationId;
  const path = String(req.originalUrl || "").split("?")[0];
  if (!orgId || path.startsWith("/api/monitoring")) return;
  const status = res.statusCode;
  entries.push({
    id: nextId++, orgId, at: new Date().toISOString(), method: req.method, path, status, ms: Math.round(ms),
    user: req.user.email || `User ${req.user.id}`,
    level: status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "INFO",
    message: String(res.locals.errorMessage || "").slice(0, 200),
    resolved: false,
  });
  if (entries.length > 2000) entries.shift();
};
exports.list = (orgId) => entries.filter((e) => e.orgId === orgId);
