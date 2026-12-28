// In-memory API request log for the Monitoring "API Performance" view.
// Keeps the last MAX_ENTRIES requests of this backend process. It is cleared on
// restart and is per instance (not shared between several backend instances).
const MAX_ENTRIES = 2000;
const entries = [];
let nextId = 1;

const levelFor = (status) => (status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "INFO");

function record(req, res, ms) {
  const orgId = req.orgId || req.user?.organizationId;
  const path = String(req.originalUrl || "").split("?")[0];
  if (!orgId || path.startsWith("/api/monitoring")) return;
  const status = res.statusCode;
  entries.push({
    id: nextId++,
    orgId,
    at: new Date().toISOString(),
    method: req.method,
    path,
    status,
    ms: Math.round(ms),
    level: levelFor(status),
    message: String(res.locals?.errorMessage || "").slice(0, 200),
    resolved: false,
  });
  if (entries.length > MAX_ENTRIES) entries.shift();
}

const list = (orgId) => entries.filter((e) => e.orgId === orgId);

// Last 24 hours, grouped per hour.
function summarize(orgId, now = Date.now()) {
  const since = now - 24 * 3600 * 1000;
  const rows = list(orgId).filter((e) => Date.parse(e.at) >= since);
  const errors = rows.filter((e) => e.level === "ERROR").length;
  const hours = new Map();
  for (const e of rows) {
    const key = e.at.slice(0, 13);
    const h = hours.get(key) || { hour: `${key}:00:00.000Z`, requests: 0, errors: 0, total: 0 };
    h.requests += 1;
    h.total += e.ms;
    if (e.level === "ERROR") h.errors += 1;
    hours.set(key, h);
  }
  const series = [...hours.values()]
    .sort((a, b) => a.hour.localeCompare(b.hour))
    .map((h) => ({
      hour: h.hour,
      requests: h.requests,
      errors: h.errors,
      ms: Math.round(h.total / h.requests),
      rate: +((h.errors / h.requests) * 100).toFixed(2),
    }));
  const n = rows.length;
  return {
    requests: n,
    errorRate: n ? +((errors / n) * 100).toFixed(2) : null,
    successRate: n ? +(100 - (errors / n) * 100).toFixed(2) : null,
    responseMs: n ? Math.round(rows.reduce((s, e) => s + e.ms, 0) / n) : null,
    series,
  };
}

const errorsFor = (orgId) => list(orgId).filter((e) => e.level !== "INFO").reverse().slice(0, 200);

function toggleResolved(orgId, id) {
  const e = list(orgId).find((x) => x.id === id);
  if (!e) return null;
  e.resolved = !e.resolved;
  return e;
}

const reset = () => { entries.length = 0; nextId = 1; };

module.exports = { record, list, summarize, errorsFor, toggleResolved, reset, MAX_ENTRIES };
