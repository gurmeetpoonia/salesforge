const { GoogleGenAI } = require("@google/genai");
const { prisma } = require("../config/postgres");

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_ENTRIES = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const ALLOWED_TYPES = new Set(["positive", "warning", "info"]);
const ALLOWED_CATEGORIES = new Set(["leads", "pipeline", "growth", "activity"]);
const ALLOWED_PRIORITIES = new Set(["high", "medium", "low"]);
const ALLOWED_ROUTES = new Set([
  "/leads",
  "/deals",
  "/analytics",
  "/campaigns",
  "/ai-insights",
  "/tools/email",
  "/tools/domain",
  "/dashboard",
]);

// Lightweight lazy-expiring Map cache (no setTimeout handles that keep test runners alive).
const insightsCache = new Map();

const getCacheKey = (orgId, userId) => `${orgId}:${userId || "anon"}`;

const getCachedInsights = (key, nowMs = Date.now()) => {
  const entry = insightsCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    insightsCache.delete(key);
    return null;
  }
  return entry.value;
};

const setCachedInsights = (key, value, ttlMs = DEFAULT_CACHE_TTL_MS, nowMs = Date.now()) => {
  if (insightsCache.has(key)) insightsCache.delete(key);
  insightsCache.set(key, { value, expiresAt: nowMs + ttlMs });
  if (insightsCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = insightsCache.keys().next().value;
    insightsCache.delete(oldestKey);
  }
};

const clearInsightsCache = (orgId) => {
  if (orgId === undefined || orgId === null) {
    insightsCache.clear();
    return;
  }
  const prefix = `${orgId}:`;
  for (const key of insightsCache.keys()) {
    if (key.startsWith(prefix)) insightsCache.delete(key);
  }
};

const formatCurrency = (value) => {
  const num = Number(value) || 0;
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(1)}k`;
  return `$${Math.round(num).toLocaleString("en-US")}`;
};

const formatSourceLabel = (source) => {
  if (!source) return "Other";
  return String(source)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
};

/**
 * Collects org-scoped CRM business metrics from PostgreSQL via Prisma.
 */
const collectBusinessMetrics = async ({ orgId, userId, now = new Date(), db = prisma }) => {
  const nowDate = new Date(now);
  const nowMs = nowDate.getTime();
  const last7d = new Date(nowMs - 7 * DAY_MS);
  const prev7d = new Date(nowMs - 14 * DAY_MS);
  const next14d = new Date(nowMs + 14 * DAY_MS);

  const [
    total,
    leadsByStatus,
    leadsBySource,
    newLeads7d,
    newLeadsPrev7d,
    highScoreUncontacted,
    myLeads,
    deals,
    emailSearches,
    domainSearches,
    socialSearches,
    unread,
  ] = await Promise.all([
    db.lead.count({ where: { orgId } }),
    db.lead.groupBy({ by: ["status"], where: { orgId }, _count: { status: true } }),
    db.lead.groupBy({ by: ["source"], where: { orgId }, _count: { source: true } }),
    db.lead.count({ where: { orgId, createdAt: { gte: last7d } } }),
    db.lead.count({ where: { orgId, createdAt: { gte: prev7d, lt: last7d } } }),
    db.lead.count({
      where: { orgId, score: { gte: 70 }, status: "new", doNotContact: false },
    }),
    userId ? db.lead.count({ where: { orgId, addedById: userId } }) : Promise.resolve(0),
    db.deal.findMany({
      where: { orgId },
      select: {
        amount: true,
        status: true,
        stage: true,
        probability: true,
        expectedCloseAt: true,
        closedAt: true,
      },
    }),
    db.emailSearch.count({ where: { orgId } }),
    db.domainSearch.count({ where: { orgId } }),
    db.analyticsEvent.count({ where: { orgId, type: "SOCIAL_SEARCH" } }),
    // Notification is user-scoped in schema.prisma (no orgId column), matching analyticsController.
    userId ? db.notification.count({ where: { userId, is_read: false } }) : Promise.resolve(0),
  ]);

  const searchTotal = emailSearches + domainSearches + socialSearches;

  const statusMap = {};
  for (const row of leadsByStatus || []) {
    statusMap[String(row.status || "").toLowerCase()] = row._count?.status || 0;
  }

  const newCount = statusMap.new || 0;
  const contacted = statusMap.contacted || 0;
  const qualified = statusMap.qualified || 0;
  const inProgress = statusMap.in_progress || 0;
  const converted = statusMap.converted || 0;
  const lost = statusMap.lost || 0;

  let topSource = null;
  for (const row of leadsBySource || []) {
    const count = row._count?.source || 0;
    if (!topSource || count > topSource.count) {
      topSource = { source: row.source, count };
    }
  }

  let activeCount = 0;
  let activeValue = 0;
  let weightedValue = 0;
  let closingSoonCount = 0;
  let closingSoonValue = 0;
  let overdueCount = 0;
  let wonCount = 0;
  let wonValue = 0;

  for (const deal of deals || []) {
    const amount = Number(deal.amount) || 0;
    const prob = Math.min(100, Math.max(0, Number(deal.probability ?? 50)));
    const st = String(deal.status || "").toUpperCase();
    const stage = String(deal.stage || "").toUpperCase();

    const isWon = st === "WON" || stage === "CLOSED_WON" || stage === "WON";
    const isLost = st === "LOST" || stage === "CLOSED_LOST" || stage === "LOST";
    const isInactive = isWon || isLost || st === "ARCHIVED" || st === "CANCELLED" || st === "CLOSED";

    if (isWon) {
      wonCount += 1;
      wonValue += amount;
      continue;
    }

    if (!isInactive) {
      activeCount += 1;
      activeValue += amount;
      weightedValue += Math.round((amount * prob) / 100);

      if (deal.expectedCloseAt) {
        const closeDate = new Date(deal.expectedCloseAt);
        if (Number.isFinite(closeDate.getTime())) {
          if (closeDate.getTime() < nowMs) {
            overdueCount += 1;
          } else if (closeDate.getTime() <= next14d.getTime()) {
            closingSoonCount += 1;
            closingSoonValue += amount;
          }
        }
      }
    }
  }

  const qualifiedRate = total > 0 ? Math.round((qualified / total) * 100) : 0;
  const conversionRate = total > 0 ? Math.round((converted / total) * 100) : 0;
  const growthPct =
    newLeadsPrev7d > 0
      ? Math.round(((newLeads7d - newLeadsPrev7d) / newLeadsPrev7d) * 100)
      : newLeads7d > 0
      ? 100
      : 0;

  return {
    total,
    qualified,
    converted,
    lost,
    newCount,
    contacted,
    inProgress,
    qualifiedRate,
    conversionRate,
    newLeads7d,
    newLeadsPrev7d,
    growthPct,
    highScoreUncontacted,
    topSource,
    searchTotal,
    searches: {
      email: emailSearches,
      domain: domainSearches,
      social: socialSearches,
      total: searchTotal,
    },
    unread,
    myLeads,
    deals: {
      total: (deals || []).length,
      activeCount,
      activeValue: Math.round(activeValue),
      weightedValue: Math.round(weightedValue),
      closingSoonCount,
      closingSoonValue: Math.round(closingSoonValue),
      overdueCount,
      wonCount,
      wonValue: Math.round(wonValue),
    },
  };
};

/**
 * Deterministic business insights engine. Always produces grounded, actionable insights.
 */
const buildRuleBasedInsights = (metrics = {}) => {
  const {
    total = 0,
    qualified = 0,
    converted = 0,
    lost = 0,
    qualifiedRate = 0,
    conversionRate = 0,
    newLeads7d = 0,
    newLeadsPrev7d = 0,
    growthPct = 0,
    highScoreUncontacted = 0,
    topSource = null,
    searchTotal = 0,
    unread = 0,
    deals = {},
  } = metrics;

  const {
    total: totalDeals = 0,
    activeCount = 0,
    activeValue = 0,
    weightedValue = 0,
    closingSoonCount = 0,
    closingSoonValue = 0,
    overdueCount = 0,
  } = deals;

  const insights = [];

  // Empty workspace onboarding state
  if (total === 0 && totalDeals === 0) {
    return {
      summary: "Your workspace is ready—add or discover your first leads to unlock live AI pipeline insights.",
      insights: [
        {
          id: "onboarding-leads",
          type: "info",
          category: "leads",
          priority: "high",
          title: "Start building your lead pipeline",
          body: "No leads or deals are tracked yet. Use Find Leads or import a CSV to start generating automated pipeline insights.",
          metric: "0 leads",
          actionLabel: "Find leads",
          actionPath: "/leads",
        },
        {
          id: "onboarding-search",
          type: "warning",
          category: "activity",
          priority: "medium",
          title: "Search tools are ready to use",
          body: "Run an Email, Domain, or Social URL search to discover verified decision-makers for your target accounts.",
          metric: "0 searches",
          actionLabel: "Open Email Search",
          actionPath: "/tools/email",
        },
      ],
    };
  }

  // 1. High-score uncontacted leads (urgent opportunity)
  if (highScoreUncontacted > 0) {
    insights.push({
      id: "hot-uncontacted-leads",
      type: "warning",
      category: "leads",
      priority: "high",
      title: `${highScoreUncontacted} high-score ${highScoreUncontacted === 1 ? "lead needs" : "leads need"} outreach`,
      body: `You have ${highScoreUncontacted} new ${highScoreUncontacted === 1 ? "lead" : "leads"} scored 70+ that haven't been contacted yet. Reaching out quickly significantly improves conversion odds.`,
      metric: `${highScoreUncontacted} hot`,
      actionLabel: "Review leads",
      actionPath: "/leads",
    });
  }

  // 2. Overdue active deals (pipeline risk)
  if (overdueCount > 0) {
    insights.push({
      id: "overdue-deals",
      type: "warning",
      category: "pipeline",
      priority: "high",
      title: `${overdueCount} active ${overdueCount === 1 ? "deal is" : "deals are"} past expected close date`,
      body: `${overdueCount} open ${overdueCount === 1 ? "deal has" : "deals have"} slipped past the target close date. Follow up with stakeholders or update close dates to keep forecasts accurate.`,
      metric: `${overdueCount} overdue`,
      actionLabel: "Inspect deals",
      actionPath: "/deals",
    });
  }

  // 3. Deals closing within 14 days
  if (closingSoonCount > 0) {
    insights.push({
      id: "closing-soon-deals",
      type: "positive",
      category: "pipeline",
      priority: "high",
      title: `${formatCurrency(closingSoonValue)} scheduled to close in 14 days`,
      body: `${closingSoonCount} active ${closingSoonCount === 1 ? "deal is" : "deals are"} approaching close within two weeks. Prioritize final proposals and follow-ups to lock in revenue.`,
      metric: `${closingSoonCount} closing`,
      actionLabel: "Open pipeline",
      actionPath: "/deals",
    });
  } else if (activeCount > 0) {
    insights.push({
      id: "active-pipeline-health",
      type: "info",
      category: "pipeline",
      priority: "medium",
      title: `${formatCurrency(activeValue)} in active deal pipeline`,
      body: `Across ${activeCount} open ${activeCount === 1 ? "deal" : "deals"}, your probability-weighted forecast is ${formatCurrency(weightedValue)}. Keep deal stages updated to track momentum.`,
      metric: `${formatCurrency(weightedValue)} weighted`,
      actionLabel: "View deals",
      actionPath: "/deals",
    });
  }

  // 4. Week-over-week lead acquisition velocity
  if (newLeads7d === 0) {
    insights.push({
      id: "no-new-leads-7d",
      type: "warning",
      category: "growth",
      priority: "high",
      title: "No new leads added this week",
      body: "It's been 7 days since a new lead entered your pipeline. Run Find Leads or launch an outreach campaign to keep top-of-funnel flow steady.",
      metric: "0 this week",
      actionLabel: "Discover leads",
      actionPath: "/leads",
    });
  } else if (newLeadsPrev7d > 0 && growthPct >= 20) {
    insights.push({
      id: "lead-velocity-up",
      type: "positive",
      category: "growth",
      priority: "medium",
      title: `Lead inflows grew ${growthPct}% week-over-week`,
      body: `You added ${newLeads7d} new leads in the past 7 days compared to ${newLeadsPrev7d} the week before. Double down on your top acquisition channel.`,
      metric: `+${growthPct}% WoW`,
      actionLabel: "View trends",
      actionPath: "/analytics",
    });
  } else if (newLeadsPrev7d > 0 && growthPct <= -20) {
    insights.push({
      id: "lead-velocity-down",
      type: "warning",
      category: "growth",
      priority: "medium",
      title: `Lead inflows dipped ${Math.abs(growthPct)}% vs. last week`,
      body: `New leads dropped from ${newLeadsPrev7d} last week to ${newLeads7d} this week. Schedule a discovery search or refresh your target roles.`,
      metric: `${growthPct}% WoW`,
      actionLabel: "Find leads",
      actionPath: "/leads",
    });
  }

  // 5. Qualification & conversion performance
  if (total > 0 && qualifiedRate >= 35) {
    insights.push({
      id: "strong-qualification",
      type: "positive",
      category: "leads",
      priority: "medium",
      title: "Strong qualified-lead ratio",
      body: `${qualifiedRate}% of your leads (${qualified}/${total}) are qualified${converted > 0 ? `, with ${conversionRate}% converted` : ""}. Focus outreach on moving qualified leads into active deals.`,
      metric: `${qualifiedRate}% qualified`,
      actionLabel: "View qualified",
      actionPath: "/leads",
    });
  } else if (total >= 10 && qualifiedRate < 15) {
    insights.push({
      id: "low-qualification",
      type: "warning",
      category: "leads",
      priority: "medium",
      title: "Qualification rate has room to improve",
      body: `Only ${qualifiedRate}% of your ${total} leads are qualified${lost > 0 ? ` (${lost} lost)` : ""}. Score your leads with AI and tighten role/location targeting.`,
      metric: `${qualifiedRate}% qualified`,
      actionLabel: "Score leads",
      actionPath: "/ai-insights",
    });
  }

  // 6. Top acquisition channel
  if (topSource && total >= 3 && topSource.count > 0) {
    const share = Math.round((topSource.count / total) * 100);
    insights.push({
      id: "top-lead-source",
      type: "info",
      category: "growth",
      priority: "low",
      title: `${formatSourceLabel(topSource.source)} is your #1 lead source`,
      body: `${share}% of your leads (${topSource.count} of ${total}) came from ${formatSourceLabel(topSource.source)}. Consider expanding volume here while diversifying secondary channels.`,
      metric: `${share}% share`,
      actionLabel: "Open analytics",
      actionPath: "/analytics",
    });
  }

  // 7. Idle search tools
  if (searchTotal === 0) {
    insights.push({
      id: "idle-search-tools",
      type: "warning",
      category: "activity",
      priority: "low",
      title: "Search tools are idle",
      body: "Try the Email, Domain, and Social URL search tools to uncover verified prospects faster.",
      metric: "0 searches",
      actionLabel: "Try Email Search",
      actionPath: "/tools/email",
    });
  }

  // 8. Unread notifications
  if (unread > 5) {
    insights.push({
      id: "pending-notifications",
      type: "info",
      category: "activity",
      priority: "low",
      title: `${unread} unread notifications awaiting review`,
      body: "You have pending updates and alerts that may include lead replies or campaign events.",
      metric: `${unread} unread`,
      actionLabel: "View leads",
      actionPath: "/leads",
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: "healthy-baseline",
      type: "positive",
      category: "growth",
      priority: "low",
      title: "All CRM metrics look steady",
      body: `You are tracking ${total} leads with ${newLeads7d} added this week. Keep up the consistent outreach and follow-up cadence.`,
      metric: `${total} leads`,
      actionLabel: "View analytics",
      actionPath: "/analytics",
    });
  }

  // Sort high -> medium -> low and cap at 6 cards
  const rank = { high: 0, medium: 1, low: 2 };
  insights.sort((a, b) => (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2));
  const selected = insights.slice(0, 6);

  // Build concise executive summary
  const summaryParts = [];
  summaryParts.push(
    `Tracking ${total} ${total === 1 ? "lead" : "leads"} (${qualifiedRate}% qualified, ${newLeads7d} new this week)`
  );
  if (activeCount > 0) {
    summaryParts.push(
      `${activeCount} active ${activeCount === 1 ? "deal" : "deals"} worth ${formatCurrency(activeValue)}`
    );
  }
  const urgentNote =
    highScoreUncontacted > 0
      ? `Top priority: contact ${highScoreUncontacted} high-score new ${highScoreUncontacted === 1 ? "lead" : "leads"}.`
      : overdueCount > 0
      ? `Top priority: review ${overdueCount} overdue ${overdueCount === 1 ? "deal" : "deals"}.`
      : newLeads7d === 0
      ? "Top priority: run a lead discovery search to restart weekly lead flow."
      : "Pipeline activity is steady—keep converting qualified prospects.";

  const summary = `${summaryParts.join(" and ")}. ${urgentNote}`;

  return { summary, insights: selected };
};

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Gemini insights timed out after ${ms}ms`)), ms)
    ),
  ]);

const sanitizeInsight = (raw, index) => {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim();
  const body = String(raw.body || "").trim();
  if (!title || !body) return null;

  const type = ALLOWED_TYPES.has(raw.type) ? raw.type : "info";
  const category = ALLOWED_CATEGORIES.has(raw.category) ? raw.category : "leads";
  const priority = ALLOWED_PRIORITIES.has(raw.priority) ? raw.priority : "medium";
  const metric = raw.metric ? String(raw.metric).trim().slice(0, 32) : null;
  const actionLabel = raw.actionLabel ? String(raw.actionLabel).trim().slice(0, 32) : null;
  const actionPath = ALLOWED_ROUTES.has(raw.actionPath) ? raw.actionPath : "/leads";

  return {
    id: `ai-insight-${index + 1}`,
    type,
    category,
    priority,
    title: title.slice(0, 110),
    body: body.slice(0, 280),
    metric,
    actionLabel: actionLabel || "View details",
    actionPath,
  };
};

/**
 * Enhances insights using Gemini when GEMINI_API_KEY (or injected aiClient) is available.
 * Automatically falls back to rule-based insights on any failure.
 */
const generateGeminiInsights = async (
  metrics,
  fallback,
  {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL || "gemini-2.5-flash",
    timeoutMs = Number(process.env.GEMINI_INSIGHTS_TIMEOUT_MS || 12000),
    aiClient = null,
  } = {}
) => {
  if (!aiClient && !apiKey) {
    return { ...fallback, source: "rules" };
  }

  try {
    const ai = aiClient || new GoogleGenAI({ apiKey });

    const prompt = `You are a B2B CRM sales analyst generating executive dashboard insights for a sales team.

Authoritative CRM Metrics (JSON):
${JSON.stringify(metrics, null, 2)}

Rules:
- Use ONLY numbers present in the metrics JSON above. Never invent figures, customer names, or events.
- Return ONLY valid JSON (no markdown fences, no commentary).
- Produce a crisp 1-2 sentence executive "summary" and 3 to 5 prioritized, actionable "insights".
- Each insight must use:
  - "type": "positive" | "warning" | "info"
  - "category": "leads" | "pipeline" | "growth" | "activity"
  - "priority": "high" | "medium" | "low"
  - "title": short headline (max 80 chars)
  - "body": specific, actionable recommendation (max 220 chars)
  - "metric": short KPI pill (e.g. "45% qualified", "$24k active", "3 hot leads")
  - "actionLabel": 2-3 word button label (e.g. "Review leads", "Inspect deals")
  - "actionPath": one of "/leads", "/deals", "/analytics", "/campaigns", "/ai-insights", "/tools/email", "/tools/domain"

Return exact JSON shape:
{
  "summary": "...",
  "insights": [
    {
      "type": "warning",
      "category": "leads",
      "priority": "high",
      "title": "...",
      "body": "...",
      "metric": "...",
      "actionLabel": "...",
      "actionPath": "/leads"
    }
  ]
}`;

    const result = await withTimeout(
      ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      }),
      timeoutMs
    );

    const rawText = result?.text?.trim();
    if (!rawText) throw new Error("Gemini returned empty insights response");

    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    const parsed = JSON.parse(cleaned);
    if (!parsed || !Array.isArray(parsed.insights)) {
      throw new Error("Gemini returned invalid insights structure");
    }

    const sanitized = parsed.insights
      .map((item, idx) => sanitizeInsight(item, idx))
      .filter(Boolean)
      .slice(0, 6);

    if (sanitized.length === 0) {
      throw new Error("Gemini returned zero valid insights");
    }

    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 320)
        : fallback.summary;

    return {
      summary,
      insights: sanitized,
      source: "gemini",
    };
  } catch (err) {
    if (process.env.NODE_ENV !== "test") {
      console.warn("[AI Insights] Falling back to rule-based engine:", err?.message || err);
    }
    return { ...fallback, source: "rules" };
  }
};

/**
 * Main entry point used by analyticsController.getAIAnalytics.
 */
const getDashboardInsights = async ({
  orgId,
  userId,
  forceRefresh = false,
  now = new Date(),
  db = prisma,
  aiClient = null,
  apiKey = process.env.GEMINI_API_KEY,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
}) => {
  const nowDate = new Date(now);
  const nowMs = nowDate.getTime();
  const key = getCacheKey(orgId, userId);

  if (!forceRefresh) {
    const cached = getCachedInsights(key, nowMs);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const metrics = await collectBusinessMetrics({ orgId, userId, now: nowDate, db });
  const ruleOutput = buildRuleBasedInsights(metrics);
  const generated = await generateGeminiInsights(metrics, ruleOutput, {
    apiKey,
    aiClient,
  });

  const payload = {
    summary: generated.summary,
    insights: generated.insights,
    metrics,
    source: generated.source,
    generatedAt: nowDate.toISOString(),
    cached: false,
  };

  setCachedInsights(key, payload, cacheTtlMs, nowMs);
  return payload;
};

module.exports = {
  collectBusinessMetrics,
  buildRuleBasedInsights,
  generateGeminiInsights,
  getDashboardInsights,
  clearInsightsCache,
};