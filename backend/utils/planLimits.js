// Plan-based limits for a real SaaS. Tweak in one place to change the whole product.
const PLAN_LIMITS = {
  FREE: {
    leads: Infinity,
    searches: Infinity,
    teamMembers: Infinity,
    apiKeys: Infinity,
    webhooks: Infinity,
    savedSearches: Infinity,
    tags: Infinity,
    exportsPerMonth: Infinity,
  },
  STARTER: {
    leads: 1000,
    searches: 500,
    teamMembers: 5,
    apiKeys: 5,
    webhooks: 5,
    savedSearches: 25,
    tags: 50,
    exportsPerMonth: 50,
  },
  PRO: {
    leads: 10000,
    searches: 5000,
    teamMembers: 25,
    apiKeys: 25,
    webhooks: 25,
    savedSearches: 100,
    tags: 200,
    exportsPerMonth: 500,
  },
  ENTERPRISE: {
    leads: Infinity,
    searches: Infinity,
    teamMembers: Infinity,
    apiKeys: Infinity,
    webhooks: Infinity,
    savedSearches: Infinity,
    tags: Infinity,
    exportsPerMonth: Infinity,
  },
};

const getPlan = (plan) => PLAN_LIMITS[plan] || PLAN_LIMITS.FREE;

const checkLimit = (plan, resource, current) => {
  const limit = getPlan(plan)[resource];
  if (limit === undefined) return { allowed: true, limit: null };
  return { allowed: current < limit, limit, current };
};

const currentPeriod = () => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

// Turns a raw (used, limit) pair into what the UI needs. Infinity does not
// survive JSON (it becomes null), so unlimited plans are flagged explicitly.
const meter = (used, limit) => {
  const unlimited = limit === undefined || limit === null || limit === Infinity;
  const safeUsed = Math.max(0, Number(used) || 0);
  if (unlimited) {
    return { used: safeUsed, limit: null, remaining: null, percent: 0, unlimited: true, exceeded: false };
  }
  return {
    used: safeUsed,
    limit,
    remaining: Math.max(0, limit - safeUsed),
    percent: limit > 0 ? Math.min(100, Math.round((safeUsed / limit) * 100)) : 100,
    unlimited: false,
    exceeded: safeUsed >= limit,
  };
};

// First instant of the current usage period (UTC month), for date-range queries.
const periodStart = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};

module.exports = { PLAN_LIMITS, getPlan, checkLimit, currentPeriod, meter, periodStart };
