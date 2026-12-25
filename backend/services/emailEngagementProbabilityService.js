const normalizeEmail = (value) => {
  if (typeof value !== "string") return "";
  const bracketed = value.match(/<([^<>]+)>/);
  const address = (bracketed ? bracketed[1] : value).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : "";
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Calculates 0-100% open, click, reply, and overall engagement probabilities
 * for a recipient using Laplace-smoothed historical campaign engagement rates.
 *
 * Weights for overall score:
 *   30% Open Probability + 35% Click Probability + 35% Reply Probability
 */
const calculateRecipientProbability = ({
  sent = 0,
  uniqueOpened = 0,
  uniqueClicked = 0,
  uniqueReplied = 0,
  openCount = 0,
  clickCount = 0,
  replyCount = 0,
  bounced = 0,
  suppressed = false,
} = {}) => {
  const safeSent = Math.max(0, Number(sent) || 0);
  const safeOpenCount = Math.max(0, Number(openCount) || 0);
  const safeClickCount = Math.max(0, Number(clickCount) || 0);
  const safeReplyCount = Math.max(0, Number(replyCount) || 0);
  const safeBounced = Math.max(0, Number(bounced) || 0);

  if (suppressed || (safeSent > 0 && safeBounced >= safeSent && safeOpenCount === 0 && safeClickCount === 0 && safeReplyCount === 0)) {
    return {
      openProbability: 0,
      clickProbability: 0,
      replyProbability: 0,
      overallProbability: 0,
      tier: "suppressed",
    };
  }

  const hasAnyEngagement = safeOpenCount > 0 || safeClickCount > 0 || safeReplyCount > 0;
  if (safeSent === 0 && !hasAnyEngagement) {
    return {
      openProbability: 25,
      clickProbability: 8,
      replyProbability: 4,
      overallProbability: 12,
      tier: "baseline",
    };
  }

  const effectiveSent = Math.max(1, safeSent);
  const effUniqueClicked = Math.min(
    effectiveSent,
    Math.max(Number(uniqueClicked) || 0, safeClickCount > 0 ? 1 : 0)
  );
  const effUniqueReplied = Math.min(
    effectiveSent,
    Math.max(Number(uniqueReplied) || 0, safeReplyCount > 0 ? 1 : 0)
  );
  // Clicking or replying proves the recipient opened the email even if pixel images were blocked.
  const effUniqueOpened = Math.min(
    effectiveSent,
    Math.max(
      Number(uniqueOpened) || 0,
      safeOpenCount > 0 ? 1 : 0,
      effUniqueClicked,
      effUniqueReplied
    )
  );

  const openRepeatBoost = Math.min(8, Math.max(0, safeOpenCount - effUniqueOpened) * 3);
  const clickRepeatBoost = Math.min(10, Math.max(0, safeClickCount - effUniqueClicked) * 4);
  const replyRepeatBoost = Math.min(10, Math.max(0, safeReplyCount - effUniqueReplied) * 5);

  const clickPrior = effUniqueOpened > 0 && effUniqueClicked === 0 ? 0.14 : 0.08;
  const replyPrior =
    effUniqueClicked > 0 && effUniqueReplied === 0
      ? 0.16
      : effUniqueOpened > 0 && effUniqueReplied === 0
        ? 0.09
        : 0.05;

  let openProbability = clamp(
    Math.round(((effUniqueOpened + 0.2) / (effectiveSent + 0.5)) * 100) + openRepeatBoost,
    1,
    99
  );
  let clickProbability = clamp(
    Math.round(((effUniqueClicked + clickPrior) / (effectiveSent + 0.5)) * 100) + clickRepeatBoost,
    1,
    99
  );
  let replyProbability = clamp(
    Math.round(((effUniqueReplied + replyPrior) / (effectiveSent + 0.5)) * 100) + replyRepeatBoost,
    1,
    99
  );

  if (safeBounced > 0) {
    const bounceFactor = Math.max(0.25, 1 - (safeBounced / effectiveSent) * 0.6);
    openProbability = Math.round(openProbability * bounceFactor);
    clickProbability = Math.round(clickProbability * bounceFactor);
    replyProbability = Math.round(replyProbability * bounceFactor);
  }

  const overallProbability = clamp(
    Math.round(0.30 * openProbability + 0.35 * clickProbability + 0.35 * replyProbability),
    0,
    99
  );

  const tier =
    overallProbability >= 60
      ? "high"
      : overallProbability >= 30
        ? "medium"
        : "low";

  return {
    openProbability,
    clickProbability,
    replyProbability,
    overallProbability,
    tier,
  };
};

const rankTopClickedRecipients = (events = [], limit = 10) => {
  const map = new Map();
  for (const event of events) {
    if (event.type !== "CLICKED") continue;
    const recipient = normalizeEmail(event.recipient);
    if (!recipient) continue;
    const cur = map.get(recipient) || { recipient, clicks: 0, messageIds: new Set() };
    cur.clicks += 1;
    if (event.messageId) cur.messageIds.add(event.messageId);
    map.set(recipient, cur);
  }
  return [...map.values()]
    .map((entry) => ({
      recipient: entry.recipient,
      clicks: entry.clicks,
      uniqueEmailsClicked: entry.messageIds.size || (entry.clicks > 0 ? 1 : 0),
    }))
    .sort((a, b) => b.clicks - a.clicks || a.recipient.localeCompare(b.recipient))
    .slice(0, Math.max(0, limit));
};

const summarizeCampaignPerEmailEngagement = (events = []) => {
  const byEmail = new Map();
  const ensure = (email) => {
    let row = byEmail.get(email);
    if (!row) {
      row = {
        email,
        sentCount: 0,
        opened: false,
        openCount: 0,
        lastOpenedAt: null,
        clicked: false,
        clickCount: 0,
        lastClickedAt: null,
        replied: false,
        replyCount: 0,
        lastRepliedAt: null,
        bounced: false,
        bounceCount: 0,
        sentMessageIds: new Set(),
        openedMessageIds: new Set(),
        clickedMessageIds: new Set(),
        repliedMessageIds: new Set(),
      };
      byEmail.set(email, row);
    }
    return row;
  };

  for (const ev of events) {
    const email = normalizeEmail(ev.recipient);
    if (!email) continue;
    const row = ensure(email);
    const key = ev.messageId || `ev:${ev.id || Math.random()}`;
    const ts = ev.createdAt ? new Date(ev.createdAt) : null;

    if (ev.type === "SENT") {
      row.sentCount += 1;
      row.sentMessageIds.add(key);
    } else if (ev.type === "OPENED") {
      row.opened = true;
      row.openCount += 1;
      row.openedMessageIds.add(key);
      if (ts && (!row.lastOpenedAt || ts > row.lastOpenedAt)) row.lastOpenedAt = ts;
    } else if (ev.type === "CLICKED") {
      row.clicked = true;
      row.clickCount += 1;
      row.clickedMessageIds.add(key);
      if (ts && (!row.lastClickedAt || ts > row.lastClickedAt)) row.lastClickedAt = ts;
    } else if (ev.type === "REPLIED") {
      row.replied = true;
      row.replyCount += 1;
      row.repliedMessageIds.add(key);
      if (ts && (!row.lastRepliedAt || ts > row.lastRepliedAt)) row.lastRepliedAt = ts;
    } else if (ev.type === "BOUNCED") {
      row.bounced = true;
      row.bounceCount += 1;
    }
  }

  return byEmail;
};

const getOrgEngagementInsights = async (prisma, orgId, { limit = 50, topLimit = 10 } = {}) => {
  const [events, leads, suppressions] = await Promise.all([
    prisma.emailEvent.findMany({
      where: {
        orgId,
        type: { in: ["SENT", "OPENED", "CLICKED", "REPLIED", "BOUNCED", "UNSUBSCRIBED", "COMPLAINED"] },
      },
      select: {
        id: true,
        type: true,
        recipient: true,
        messageId: true,
        createdAt: true,
      },
    }),
    prisma.lead.findMany({
      where: { orgId },
      select: {
        id: true,
        name: true,
        email: true,
        companyName: true,
        status: true,
        doNotContact: true,
      },
    }),
    prisma.suppression?.findMany
      ? prisma.suppression.findMany({
          where: { orgId },
          select: { email: true, reason: true },
        }).catch(() => [])
      : Promise.resolve([]),
  ]);

  const suppressedSet = new Set(
    (suppressions || []).map((s) => normalizeEmail(s.email)).filter(Boolean)
  );
  const leadByEmail = new Map();
  for (const lead of leads || []) {
    const email = normalizeEmail(lead.email);
    if (!email) continue;
    leadByEmail.set(email, lead);
    if (lead.doNotContact) suppressedSet.add(email);
  }

  const byEmail = summarizeCampaignPerEmailEngagement(events || []);
  for (const ev of events || []) {
    if (ev.type === "UNSUBSCRIBED" || ev.type === "COMPLAINED") {
      const email = normalizeEmail(ev.recipient);
      if (email) suppressedSet.add(email);
    }
  }

  // Include CRM leads even if they haven't received a campaign email yet (baseline score)
  for (const [email] of leadByEmail) {
    if (!byEmail.has(email)) {
      byEmail.set(email, {
        email,
        sentCount: 0,
        opened: false,
        openCount: 0,
        lastOpenedAt: null,
        clicked: false,
        clickCount: 0,
        lastClickedAt: null,
        replied: false,
        replyCount: 0,
        lastRepliedAt: null,
        bounced: false,
        bounceCount: 0,
        sentMessageIds: new Set(),
        openedMessageIds: new Set(),
        clickedMessageIds: new Set(),
        repliedMessageIds: new Set(),
      });
    }
  }

  const recipients = [];
  let totalSent = 0;
  let totalOpens = 0;
  let totalClicks = 0;
  let totalReplies = 0;

  for (const [email, stats] of byEmail.entries()) {
    const lead = leadByEmail.get(email) || null;
    const suppressed = suppressedSet.has(email);
    const uniqueSent = stats.sentMessageIds.size || stats.sentCount;
    const probs = calculateRecipientProbability({
      sent: uniqueSent,
      uniqueOpened: stats.openedMessageIds.size,
      uniqueClicked: stats.clickedMessageIds.size,
      uniqueReplied: stats.repliedMessageIds.size,
      openCount: stats.openCount,
      clickCount: stats.clickCount,
      replyCount: stats.replyCount,
      bounced: stats.bounceCount,
      suppressed,
    });

    totalSent += stats.sentCount;
    totalOpens += stats.openCount;
    totalClicks += stats.clickCount;
    totalReplies += stats.replyCount;

    const lastActivityDates = [stats.lastOpenedAt, stats.lastClickedAt, stats.lastRepliedAt].filter(Boolean);
    const lastActivityAt = lastActivityDates.length
      ? new Date(Math.max(...lastActivityDates.map((d) => d.getTime())))
      : null;

    recipients.push({
      email,
      leadId: lead?.id || null,
      name: lead?.name || null,
      companyName: lead?.companyName || null,
      leadStatus: lead?.status || null,
      sentCount: stats.sentCount,
      opened: stats.opened,
      openCount: stats.openCount,
      clicked: stats.clicked,
      clickCount: stats.clickCount,
      replied: stats.replied,
      replyCount: stats.replyCount,
      bounced: stats.bounced,
      suppressed,
      ...probs,
      lastActivityAt,
    });
  }

  const sortedByProbability = [...recipients].sort(
    (a, b) =>
      Number(a.suppressed) - Number(b.suppressed) ||
      b.overallProbability - a.overallProbability ||
      b.replyProbability - a.replyProbability ||
      b.clickProbability - a.clickProbability ||
      b.openProbability - a.openProbability ||
      a.email.localeCompare(b.email)
  );

  const topClickedRecipients = [...recipients]
    .filter((r) => r.clickCount > 0)
    .sort((a, b) => b.clickCount - a.clickCount || b.overallProbability - a.overallProbability || a.email.localeCompare(b.email))
    .slice(0, topLimit)
    .map((r) => ({
      recipient: r.email,
      name: r.name,
      leadId: r.leadId,
      clicks: r.clickCount,
      sentCount: r.sentCount,
      clickProbability: r.clickProbability,
      overallProbability: r.overallProbability,
    }));

  const topRepliedRecipients = [...recipients]
    .filter((r) => r.replyCount > 0)
    .sort((a, b) => b.replyCount - a.replyCount || b.overallProbability - a.overallProbability || a.email.localeCompare(b.email))
    .slice(0, topLimit)
    .map((r) => ({
      recipient: r.email,
      name: r.name,
      leadId: r.leadId,
      replies: r.replyCount,
      sentCount: r.sentCount,
      replyProbability: r.replyProbability,
      overallProbability: r.overallProbability,
    }));

  const topPredictedRecipients = sortedByProbability
    .filter((r) => !r.suppressed)
    .slice(0, topLimit);

  const activePool = recipients.filter((r) => !r.suppressed);
  const avgProbability = activePool.length
    ? Math.round(activePool.reduce((acc, r) => acc + r.overallProbability, 0) / activePool.length)
    : 0;

  return {
    summary: {
      totalRecipients: recipients.length,
      trackedRecipients: recipients.filter((r) => r.sentCount > 0).length,
      totalSent,
      totalOpens,
      totalClicks,
      totalReplies,
      avgProbability,
    },
    topClickedRecipients,
    topRepliedRecipients,
    topPredictedRecipients,
    recipients: sortedByProbability.slice(0, Math.max(1, limit)),
    generatedAt: new Date().toISOString(),
  };
};

module.exports = {
  normalizeEmail,
  calculateRecipientProbability,
  rankTopClickedRecipients,
  summarizeCampaignPerEmailEngagement,
  getOrgEngagementInsights,
};
