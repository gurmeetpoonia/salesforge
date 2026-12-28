const KNOWLEDGE = [
  {
    title: "SalesForge overview",
    routes: ["/dashboard"],
    aliases: ["salesforge", "crm", "platform", "getting started", "dashboard"],
    content:
      "SalesForge is a CRM for managing leads and sales work. The signed-in app navigation includes leads, deals, campaigns, sequences, inbox, analytics, workflows, contacts, organizations, settings, and other sales/support tools. Use the relevant page in the sidebar for the feature.",
  },
  {
    title: "Leads",
    routes: ["/leads"],
    aliases: ["lead", "leads", "prospect", "prospects", "find leads", "csv", "excel", "import", "scraper"],
    content:
      "Open Leads from the sidebar to manage CRM leads. The Find Leads flow keeps discovered candidates separate until a user adds them. Discover new starts a background search. CSV/Excel ingestion validates rows and shows qualified and rejected results; imported leads are not saved automatically, so select qualified rows and use the save action shown in the page.",
  },
  {
    title: "Campaigns and campaign optimization",
    routes: ["/campaigns"],
    aliases: ["campaign", "campaigns", "email campaign", "optimization", "open rate", "click rate", "reply rate", "tracking"],
    content:
      "Open Campaigns from the sidebar to manage campaigns. The Campaign Optimization view shows a per-campaign funnel (enrolled, sent, delivered, opened, clicked, replied), open/click/reply rates, and recommendations. Tracking metrics may be unavailable until tracking is active and events are recorded.",
  },
  {
    title: "Sequences and workflows",
    routes: ["/sequences", "/workflows"],
    aliases: ["sequence", "sequences", "workflow", "workflows", "automation", "follow up", "follow-up"],
    content:
      "Sequences and Workflows are separate Automation pages in the sidebar. Use Sequences to manage outreach sequences and Workflows for CRM automation. Open the relevant page to review its available controls before advising on exact configuration steps.",
  },
  {
    title: "Inbox and email",
    routes: ["/inbox"],
    aliases: ["inbox", "email", "emails", "reply", "replies", "mail"],
    content:
      "Open Inbox from the sidebar to work with email conversations. Email sending, reply detection, and tracking depend on the account's configured email integration and tracking setup; do not claim a message was sent or a reply was received unless the user confirms it in the app.",
  },
  {
    title: "Analytics, insights, and reports",
    routes: ["/analytics", "/insights", "/reports"],
    aliases: ["analytics", "insight", "insights", "report", "reports", "metrics", "performance", "statistics"],
    content:
      "Analytics, Insights, and Reports are available from the sidebar. Use Analytics for CRM metrics, Insights for analysis views, and Reports for reporting. The dashboard also provides a general workspace overview. Explain that displayed results depend on the data available to that organization.",
  },
  {
    title: "Contacts and organizations",
    routes: ["/contacts", "/organizations"],
    aliases: ["contact", "contacts", "organization", "organizations", "company", "companies", "account"],
    content:
      "Use Contacts to manage people records and Organizations to manage company records. Open the relevant page from the sidebar to search or view records. The chatbot cannot see or change a user's actual records.",
  },
  {
    title: "Deals, quotes, and products",
    routes: ["/deals", "/quotes", "/products"],
    aliases: ["deal", "deals", "opportunity", "opportunities", "quote", "quotes", "product", "products", "price book", "pricing"],
    content:
      "SalesForge has separate pages for Deals, Quotes, and Products. Use Deals for sales opportunities, Quotes for quote records, and Products for product catalog items. Exact actions and required fields should be confirmed on the relevant page.",
  },
  {
    title: "Activities, calendar, and calls",
    routes: ["/activities", "/calendar", "/calls"],
    aliases: ["activity", "activities", "task", "tasks", "calendar", "meeting", "meetings", "call", "calls"],
    content:
      "Activities, Calendar, and Calls are available as separate sidebar pages for sales work and scheduling. Use the page matching the task; do not assume an activity or call is linked to a record unless that relationship is visible in the app.",
  },
  {
    title: "Search and lead research",
    routes: ["/tools/email", "/tools/domain", "/tools/database", "/tools/url"],
    aliases: ["search", "searches", "email search", "domain search", "database search", "social url", "linkedin", "research"],
    content:
      "The Searches section provides Email, Domain, Database, and Social URL tools. These tools support finding contact information or profiles. Search availability and results depend on the configured service and the query; explain limits rather than promising a result.",
  },
  {
    title: "Support tools and knowledge base",
    routes: ["/tickets", "/surveys", "/kb"],
    aliases: ["ticket", "tickets", "survey", "surveys", "knowledge base", "support", "help article"],
    content:
      "The Support section contains Tickets, Surveys, and Knowledge base pages. Open the matching page from the sidebar to manage support records, surveys, or knowledge-base content.",
  },
  {
    title: "Templates, playbooks, and content",
    routes: ["/templates", "/playbooks"],
    aliases: ["template", "templates", "playbook", "playbooks", "email template", "content"],
    content:
      "Templates and Playbooks are available from the sidebar. Use Templates for reusable content and Playbooks for sales guidance. Check the page for the available actions and permissions.",
  },
  {
    title: "Settings, account, and privacy",
    routes: ["/settings", "/settings/2fa", "/settings/suppressions", "/data"],
    aliases: ["setting", "settings", "password", "two factor", "2fa", "privacy", "data export", "suppression", "unsubscribe"],
    content:
      "Settings and account tools are in the sidebar. Related pages include two-factor authentication, the suppression list, notification preferences, and Data & privacy. Account changes may require appropriate permissions; do not ask users to share passwords or verification codes.",
  },
  {
    title: "Team and billing",
    routes: ["/team", "/billing", "/quotas", "/commissions", "/territories"],
    aliases: ["team", "teammate", "invite", "billing", "subscription", "quota", "quotas", "commission", "commissions", "territory", "territories"],
    content:
      "Team and Billing have dedicated sidebar pages. Sales tools also include Territories, Quotas, and Commissions. Access and available actions can vary by role and account plan; check the user's page or ask an administrator.",
  },
  {
    title: "Integrations and developer tools",
    routes: ["/integrations", "/api-keys", "/webhooks"],
    aliases: ["integration", "integrations", "api key", "api keys", "webhook", "webhooks", "connect", "connected app"],
    content:
      "Developer tools include Integrations, API keys, and Webhooks. Credentials and API keys are secrets: never ask users to paste them into chat, commit them to code, or expose them in frontend output. Use the app's secure configuration process.",
  },
  {
    title: "Other CRM modules",
    routes: ["/documents", "/contracts", "/health-scores", "/ai-insights", "/custom-fields", "/usage", "/notifications-prefs", "/audit"],
    aliases: ["document", "documents", "contract", "contracts", "health score", "health scores", "ai insights", "custom field", "custom fields", "usage", "notification", "notifications", "audit log"],
    content:
      "Other available modules include Documents, Contracts, Health scores, AI insights, Custom fields, Usage, Notifications, and Audit log. Open the corresponding page from the sidebar; exact controls and access depend on the user's role and the page.",
  },
];

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "can", "do", "for", "how", "i", "in", "is", "it",
  "me", "my", "of", "on", "or", "the", "to", "we", "what", "where", "with",
]);

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreEntry(entry, query) {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return 0;

  const queryTokens = new Set(
    normalizedQuery.split(" ").filter((token) => token && !STOP_WORDS.has(token)),
  );
  let score = 0;

  for (const alias of entry.aliases) {
    const normalizedAlias = normalizeText(alias);
    const aliasTokens = normalizedAlias.split(" ").filter(Boolean);

    if (` ${normalizedQuery} `.includes(` ${normalizedAlias} `)) {
      score += aliasTokens.length > 1 ? 4 : 2;
    } else if (aliasTokens.length > 1 && aliasTokens.every((token) => queryTokens.has(token))) {
      score += 2;
    } else if (aliasTokens.length === 1 && queryTokens.has(aliasTokens[0])) {
      score += 1;
    }
  }

  return score;
}

function getRecentUserMessages(history) {
  if (!Array.isArray(history)) return [];

  return history
    .filter((item) => item?.sender === "user" && typeof item.text === "string")
    .slice(-3)
    .map((item) => item.text.slice(0, 500));
}

function findCurrentPage(pathname) {
  if (typeof pathname !== "string" || pathname.length > 200) return null;

  const normalizedPath = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  const matchingPages = KNOWLEDGE.flatMap((entry) =>
    entry.routes.map((route) => ({ entry, route })),
  )
    .filter(({ route }) =>
      normalizedPath === route || (route !== "/" && normalizedPath.startsWith(`${route}/`)),
    )
    .sort((a, b) => b.route.length - a.route.length);

  return matchingPages[0] || null;
}

function buildChatKnowledgeContext({ message, history, pathname } = {}) {
  const recentUserMessages = getRecentUserMessages(history);
  const currentPage = findCurrentPage(pathname);
  const ranked = KNOWLEDGE
    .map((entry) => {
      const currentScore = scoreEntry(entry, message);
      const historyScore = recentUserMessages.reduce(
        (total, previousMessage) => total + scoreEntry(entry, previousMessage) * 0.35,
        0,
      );
      return { entry, score: currentScore + historyScore };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  const selected = currentPage ? [currentPage.entry] : [];
  for (const { entry } of ranked) {
    if (!selected.includes(entry) && selected.length < 4) selected.push(entry);
  }
  if (selected.length === 0) selected.push(KNOWLEDGE[0]);

  const productNotes = selected
    .map((entry) => `- ${entry.title} (${entry.routes.join(", ")}): ${entry.content}`)
    .join("\n");

  return [
    "SalesForge CRM product guidance:",
    currentPage
      ? `The user is currently viewing the ${currentPage.entry.title} page (${currentPage.route}). If relevant, acknowledge they are already on that page and guide them from there. This route tells you only which page is open; it does not give you access to records or let you control the UI.`
      : "The user's current CRM page is unknown. Do not assume which page they are viewing.",
    "Use the product notes below as the source of truth. Answer the user's question directly first. For a how-to request, give short, ordered steps and name the relevant page or route. For a problem, briefly state the most likely cause supported by the information, give actionable steps, and explain how to verify whether they worked.",
    "If essential details are missing, ask one focused clarifying question instead of guessing. If the cause is uncertain, say what is known and label possibilities as possibilities. If the suggested steps do not solve the issue, ask for the specific non-sensitive error or result needed to continue troubleshooting.",
    "Do not invent features, exact button labels, settings, or account data. If a detail is not covered, say so and direct the user to the relevant page or an administrator rather than presenting a guess as fact.",
    "You cannot access or change the user's live CRM records. Do not claim to have checked or changed them. Never request passwords, verification codes, or API keys.",
    productNotes,
  ].join("\n");
}

module.exports = { buildChatKnowledgeContext };
