const test = require("node:test");
const assert = require("node:assert");
const { mock } = require("node:test");

const aiInsightsService = require("../services/aiInsightsService");
const analyticsController = require("../controllers/analyticsController");

const makeFakeDb = (overrides = {}) => {
  const leadCounts = overrides.leadCounts || [20, 6, 3, 2, 8]; // total, 7d, prev7d, hotUncontacted, myLeads
  let leadCountCall = 0;

  const calls = {
    leadCount: [],
    leadGroupBy: [],
    dealFindMany: [],
    emailSearchCount: [],
    domainSearchCount: [],
    analyticsEventCount: [],
    notificationCount: [],
  };

  return {
    calls,
    lead: {
      count: async (args) => {
        calls.leadCount.push(args);
        const idx = leadCountCall++;
        return leadCounts[idx] ?? 0;
      },
      groupBy: async (args) => {
        calls.leadGroupBy.push(args);
        if (args.by[0] === "status") {
          return overrides.byStatus || [
            { status: "new", _count: { status: 5 } },
            { status: "qualified", _count: { status: 9 } },
            { status: "converted", _count: { status: 4 } },
            { status: "lost", _count: { status: 2 } },
          ];
        }
        return overrides.bySource || [
          { source: "linkedin", _count: { source: 12 } },
          { source: "csv", _count: { source: 8 } },
        ];
      },
    },
    deal: {
      findMany: async (args) => {
        calls.dealFindMany.push(args);
        return (
          overrides.deals || [
            {
              amount: 25000,
              status: "ACTIVE",
              stage: "PROPOSAL",
              probability: 60,
              expectedCloseAt: new Date("2026-12-20T00:00:00Z"),
              closedAt: null,
            },
            {
              amount: 10000,
              status: "ACTIVE",
              stage: "NEGOTIATION",
              probability: 80,
              expectedCloseAt: new Date("2026-12-01T00:00:00Z"), // overdue
              closedAt: null,
            },
          ]
        );
      },
    },
    emailSearch: {
      count: async (args) => {
        calls.emailSearchCount.push(args);
        return overrides.emailSearches ?? 5;
      },
    },
    domainSearch: {
      count: async (args) => {
        calls.domainSearchCount.push(args);
        return overrides.domainSearches ?? 6;
      },
    },
    analyticsEvent: {
      count: async (args) => {
        calls.analyticsEventCount.push(args);
        return overrides.socialSearches ?? 3;
      },
    },
    notification: {
      count: async (args) => {
        calls.notificationCount.push(args);
        return overrides.unread ?? 2;
      },
    },
  };
};

test("AI Insights Service - Rule-Based Engine & Query Scoping", async (t) => {
  await t.test("empty CRM returns onboarding insights without divide-by-zero errors", () => {
    const out = aiInsightsService.buildRuleBasedInsights({
      total: 0,
      qualified: 0,
      converted: 0,
      qualifiedRate: 0,
      conversionRate: 0,
      newLeads7d: 0,
      newLeadsPrev7d: 0,
      growthPct: 0,
      highScoreUncontacted: 0,
      searchTotal: 0,
      unread: 0,
      deals: { total: 0, activeCount: 0, activeValue: 0, weightedValue: 0, closingSoonCount: 0, overdueCount: 0 },
    });

    assert.ok(out.summary.length > 10);
    assert.strictEqual(out.insights.length, 2);
    assert.strictEqual(out.insights[0].id, "onboarding-leads");
    assert.strictEqual(out.insights[0].actionPath, "/leads");
  });

  await t.test("scopes every org-level DB query to orgId and counts only search activity", async () => {
    const db = makeFakeDb({ emailSearches: 5, domainSearches: 6, socialSearches: 3 });
    const metrics = await aiInsightsService.collectBusinessMetrics({
      orgId: 101,
      userId: 5,
      now: new Date("2026-12-12T10:00:00Z"),
      db,
    });

    // Verify all org-scoped queries filter by orgId = 101
    assert.strictEqual(db.calls.leadCount.length, 5);
    for (const call of db.calls.leadCount) {
      assert.strictEqual(call.where.orgId, 101);
    }
    assert.strictEqual(db.calls.leadGroupBy.length, 2);
    for (const call of db.calls.leadGroupBy) {
      assert.strictEqual(call.where.orgId, 101);
    }
    assert.strictEqual(db.calls.dealFindMany.length, 1);
    assert.strictEqual(db.calls.dealFindMany[0].where.orgId, 101);

    // Verify search activity counts email + domain + SOCIAL_SEARCH (not generic analytics events)
    assert.deepStrictEqual(db.calls.emailSearchCount, [{ where: { orgId: 101 } }]);
    assert.deepStrictEqual(db.calls.domainSearchCount, [{ where: { orgId: 101 } }]);
    assert.deepStrictEqual(db.calls.analyticsEventCount, [{ where: { orgId: 101, type: "SOCIAL_SEARCH" } }]);
    assert.strictEqual(metrics.searchTotal, 14);
    assert.deepStrictEqual(metrics.searches, { email: 5, domain: 6, social: 3, total: 14 });

    // Notification is user-scoped (no orgId column on Notification model)
    assert.deepStrictEqual(db.calls.notificationCount, [{ where: { userId: 5, is_read: false } }]);
  });

  await t.test("detects hot uncontacted leads, overdue deals, closing soon deals, growth, and strong qualification", async () => {
    const db = makeFakeDb();
    const metrics = await aiInsightsService.collectBusinessMetrics({
      orgId: 101,
      userId: 5,
      now: new Date("2026-12-12T10:00:00Z"),
      db,
    });

    assert.strictEqual(metrics.total, 20);
    assert.strictEqual(metrics.qualifiedRate, 45);
    assert.strictEqual(metrics.conversionRate, 20);
    assert.strictEqual(metrics.growthPct, 100); // 6 vs 3
    assert.strictEqual(metrics.highScoreUncontacted, 2);
    assert.strictEqual(metrics.deals.activeCount, 2);
    assert.strictEqual(metrics.deals.activeValue, 35000);
    assert.strictEqual(metrics.deals.weightedValue, 23000); // 15000 + 8000
    assert.strictEqual(metrics.deals.closingSoonCount, 1);
    assert.strictEqual(metrics.deals.overdueCount, 1);

    const out = aiInsightsService.buildRuleBasedInsights(metrics);
    const ids = out.insights.map((i) => i.id);

    assert.ok(ids.includes("hot-uncontacted-leads"));
    assert.ok(ids.includes("overdue-deals"));
    assert.ok(ids.includes("closing-soon-deals"));
    assert.ok(ids.includes("lead-velocity-up"));
    assert.ok(ids.includes("strong-qualification"));
    assert.strictEqual(out.insights[0].priority, "high");
  });

  await t.test("flags idle search tools, zero weekly leads, and high unread notifications", () => {
    const out = aiInsightsService.buildRuleBasedInsights({
      total: 12,
      qualified: 1,
      converted: 0,
      lost: 4,
      qualifiedRate: 8,
      conversionRate: 0,
      newLeads7d: 0,
      newLeadsPrev7d: 5,
      growthPct: -100,
      highScoreUncontacted: 0,
      searchTotal: 0,
      unread: 9,
      deals: { total: 0, activeCount: 0, activeValue: 0, weightedValue: 0, closingSoonCount: 0, overdueCount: 0 },
    });

    const ids = out.insights.map((i) => i.id);
    assert.ok(ids.includes("no-new-leads-7d"));
    assert.ok(ids.includes("low-qualification"));
    assert.ok(ids.includes("idle-search-tools"));
    assert.ok(ids.includes("pending-notifications"));
  });
});

test("AI Insights Service - Gemini Generation & Fallback", async (t) => {
  const sampleMetrics = { total: 10, qualified: 5, qualifiedRate: 50, newLeads7d: 4, deals: { activeCount: 1, activeValue: 15000 } };
  const fallback = aiInsightsService.buildRuleBasedInsights(sampleMetrics);

  await t.test("uses Gemini output when valid JSON is returned and sanitizes unknown routes", async () => {
    const fakeAiClient = {
      models: {
        generateContent: async () => ({
          text: "```json\n" + JSON.stringify({
            summary: "Strong pipeline momentum with 50% qualified leads.",
            insights: [
              {
                type: "positive",
                category: "leads",
                priority: "high",
                title: "Half your pipeline is qualified",
                body: "Convert the 5 qualified leads into deals this week.",
                metric: "50% qualified",
                actionLabel: "Open leads",
                actionPath: "/leads",
              },
              {
                type: "warning",
                category: "pipeline",
                priority: "medium",
                title: "Verify deal close timeline",
                body: "Confirm next steps on your $15k active opportunity.",
                metric: "$15k active",
                actionLabel: "Check deals",
                actionPath: "/non-existent-route", // should be sanitized to /leads
              },
            ],
          }) + "\n```",
        }),
      },
    };

    const res = await aiInsightsService.generateGeminiInsights(sampleMetrics, fallback, {
      aiClient: fakeAiClient,
    });

    assert.strictEqual(res.source, "gemini");
    assert.strictEqual(res.summary, "Strong pipeline momentum with 50% qualified leads.");
    assert.strictEqual(res.insights.length, 2);
    assert.strictEqual(res.insights[0].actionPath, "/leads");
    assert.strictEqual(res.insights[1].actionPath, "/leads"); // sanitized
  });

  await t.test("falls back to rule-based engine when API key is missing", async () => {
    const res = await aiInsightsService.generateGeminiInsights(sampleMetrics, fallback, {
      apiKey: "",
      aiClient: null,
    });

    assert.strictEqual(res.source, "rules");
    assert.deepStrictEqual(res.insights, fallback.insights);
  });

  await t.test("falls back to rule-based engine when Gemini throws or returns invalid JSON", async () => {
    const failingAi = {
      models: {
        generateContent: async () => {
          throw new Error("503 Service Unavailable");
        },
      },
    };

    const res1 = await aiInsightsService.generateGeminiInsights(sampleMetrics, fallback, {
      aiClient: failingAi,
    });
    assert.strictEqual(res1.source, "rules");

    const badJsonAi = {
      models: {
        generateContent: async () => ({ text: "not valid json {{" }),
      },
    };
    const res2 = await aiInsightsService.generateGeminiInsights(sampleMetrics, fallback, {
      aiClient: badJsonAi,
    });
    assert.strictEqual(res2.source, "rules");
  });
});

test("AI Insights Service - Caching, Refresh & Org Isolation", async (t) => {
  t.beforeEach(() => aiInsightsService.clearInsightsCache());

  await t.test("caches per orgId+userId, scopes DB queries per tenant, and honors forceRefresh", async () => {
    const dbOrg1 = makeFakeDb();

    const first = await aiInsightsService.getDashboardInsights({
      orgId: 1,
      userId: 10,
      db: dbOrg1,
      apiKey: "",
      now: new Date("2026-12-12T10:00:00Z"),
    });
    assert.strictEqual(first.cached, false);
    assert.strictEqual(first.source, "rules");
    const countAfterFirst = dbOrg1.calls.leadCount.length;
    assert.ok(dbOrg1.calls.leadCount.every((c) => c.where.orgId === 1));
    assert.strictEqual(dbOrg1.calls.dealFindMany[0].where.orgId, 1);

    // Second call hits cache
    const second = await aiInsightsService.getDashboardInsights({
      orgId: 1,
      userId: 10,
      db: dbOrg1,
      apiKey: "",
      now: new Date("2026-12-12T10:01:00Z"),
    });
    assert.strictEqual(second.cached, true);
    assert.strictEqual(dbOrg1.calls.leadCount.length, countAfterFirst);

    // Different orgId must NOT receive org 1's cached insights and must query DB with orgId = 2
    const dbOrg2 = makeFakeDb({
      leadCounts: [0, 0, 0, 0, 0],
      byStatus: [],
      bySource: [],
      deals: [],
      emailSearches: 0,
      domainSearches: 0,
      socialSearches: 0,
      unread: 0,
    });
    const org2Res = await aiInsightsService.getDashboardInsights({
      orgId: 2,
      userId: 10,
      db: dbOrg2,
      apiKey: "",
      now: new Date("2026-12-12T10:01:00Z"),
    });
    assert.strictEqual(org2Res.cached, false);
    assert.strictEqual(org2Res.metrics.total, 0);
    assert.ok(dbOrg2.calls.leadCount.every((c) => c.where.orgId === 2));
    assert.ok(dbOrg2.calls.leadGroupBy.every((c) => c.where.orgId === 2));
    assert.strictEqual(dbOrg2.calls.dealFindMany[0].where.orgId, 2);
    assert.strictEqual(dbOrg2.calls.emailSearchCount[0].where.orgId, 2);
    assert.strictEqual(dbOrg2.calls.domainSearchCount[0].where.orgId, 2);
    assert.strictEqual(dbOrg2.calls.analyticsEventCount[0].where.orgId, 2);

    // forceRefresh bypasses cache
    const refreshed = await aiInsightsService.getDashboardInsights({
      orgId: 1,
      userId: 10,
      forceRefresh: true,
      db: dbOrg1,
      apiKey: "",
      now: new Date("2026-12-12T10:02:00Z"),
    });
    assert.strictEqual(refreshed.cached, false);
    assert.ok(dbOrg1.calls.leadCount.length > countAfterFirst);
  });
});

test("Analytics Controller - getAIAnalytics", async () => {
  const stub = mock.method(aiInsightsService, "getDashboardInsights", async ({ orgId, userId, forceRefresh }) => ({
    summary: "Mock summary",
    insights: [{ id: "1", type: "positive", category: "leads", priority: "high", title: "Great ratio", body: "Details" }],
    metrics: { total: 10, qualified: 5 },
    source: "rules",
    generatedAt: "2026-12-12T10:00:00.000Z",
    cached: !forceRefresh,
    _echo: { orgId, userId, forceRefresh },
  }));

  let resolveRes;
  const done = new Promise((r) => { resolveRes = r; });
  const res = {
    statusCode: 200,
    jsonData: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.jsonData = d; resolveRes(); return this; },
  };
  const next = mock.fn(() => resolveRes());

  analyticsController.getAIAnalytics(
    { orgId: 42, user: { id: 7 }, query: { refresh: "true" } },
    res,
    next
  );
  await done;

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.jsonData.success, true);
  assert.strictEqual(res.jsonData.data.summary, "Mock summary");
  assert.strictEqual(res.jsonData.data._echo.orgId, 42);
  assert.strictEqual(res.jsonData.data._echo.userId, 7);
  assert.strictEqual(res.jsonData.data._echo.forceRefresh, true);

  stub.mock.restore();
});