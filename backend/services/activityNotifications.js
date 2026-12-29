// In-app only. Do not send a second email when someone replies.
const { createHash } = require("node:crypto");
const bus = require("./eventBus");
const logger = require("../utils/logger");

const events = {
  CAMPAIGN_COMPLETED: ["system", d => {
    const counts = [["failed", d.failed], ["bounced", d.bounced], ["stopped", d.stopped]]
      .filter(([, count]) => count > 0).map(([status, count]) => `${count} ${status}`);
    return [`Campaign "${d.name}" completed.${counts.length ? ` Recipient outcomes: ${counts.join(", ")}.` : ""}`, `/campaigns?campaignId=${d.campaignId}`];
  }],
  CAMPAIGN_ACTIVATED: ["system", d => [
    `Scheduled campaign "${d.name}" started. Enrolled ${d.enrolled}; skipped ${d.skipped} ineligible recipient(s).`,
    `/campaigns?campaignId=${d.campaignId}`,
  ]],
  CAMPAIGN_ACTIVATION_FAILED: ["system", d => [
    `Campaign "${d.name}" could not start. Review its settings before rescheduling.`,
    `/campaigns?campaignId=${d.campaignId}`,
  ]],
  CAMPAIGN_CANCELLED: ["system", d => [`Campaign “${d.name}” was cancelled.`, `/campaigns?campaignId=${d.campaignId}`]],
  CAMPAIGN_REPLY: ["system", d => [`New reply to “${d.name}”.`, `/inbox?conversation=${d.conversationId}`]],
  INBOX_REPLY_SENT: ["system", d => [`Reply sent in conversation #${d.conversationId}.`, `/inbox?conversation=${d.conversationId}`]],
  SCRAPER_COMPLETED: ["lead", d => [`Lead search finished. Found ${d.count}, saved ${d.saved}.`, "/leads"]],
  SCRAPER_FAILED: ["lead", () => ["Lead search failed. Open Leads to try again.", "/leads"]],
  LEADS_IMPORTED: ["lead", d => [`Added ${d.count} lead(s) to the CRM.`, "/leads"]],
  LEADS_UPDATED: ["lead", d => [`Updated ${d.count} lead(s).`, "/leads"]],
  LEADS_DELETED: ["lead", d => [`Deleted ${d.count} lead(s).`, "/leads"]],
  LEAD_ENRICHED: ["lead", d => [
    `Lead #${d.leadId} enrichment ${d.partial ? "finished with incomplete source checks" : "completed"}. Fields updated: ${d.count}.`,
    `/leads/${d.leadId}`,
  ]],
  LEAD_ENRICHMENT_FAILED: ["lead", d => [
    `Enrichment for lead #${d.leadId} failed. Open the lead to review the job.`, `/leads/${d.leadId}`,
  ]],
  WORKFLOW: ["system", d => [d.message, d.leadId ? `/leads/${d.leadId}` : "/workflows"]],
  SUPPRESSION_SAVED: ["system", d => [`Suppression #${d.id} saved (${d.reason}).`, "/settings/suppressions"]],
  SUPPRESSION_REMOVED: ["system", d => [d.leadId ? `Contact restriction removed for lead #${d.leadId}.` : `Suppression #${d.id} removed.`, "/settings/suppressions"]],
};

// Publish only after the caller has committed the notification row.
function publishInApp({ id, userId, orgId, type, message }, category) {
  bus.publish(`user:${userId}`, {
    event: "notification.new", payload: { id, category, type, orgId, message },
    at: new Date().toISOString(),
  });
}

// Shared write path for both the existing dispatcher and the new module events.
async function storeInApp(prisma, data, category) {
  const row = await prisma.notification.create({ data });
  publishInApp({ id: row.id, ...data }, category);
  return row;
}

// Prepare a scoped notification using the same preferences and event identity
// for single writes and callers that need to commit several records together.
async function prepareInApp(type, { orgId, userId, key, ...details }, prisma) {
  if (!orgId || !events[type] || !userId || !await prisma.user.findFirst({
    where: { id: userId, organizationId: orgId }, select: { id: true },
  })) return null;
  const [category, format] = events[type];
  const pref = await prisma.notificationPreference.findFirst({
    where: { userId, category, channel: "in_app", OR: [{ orgId }, { orgId: null }] },
    orderBy: { orgId: { sort: "desc", nulls: "last" } },
  });
  if (pref?.enabled === false) return null;
  const [message, link] = format(details);
  const eventKey = key == null ? null : createHash("sha256")
    .update(JSON.stringify([orgId, userId, type, key])).digest("hex");
  return { category, data: { orgId, userId, type, eventKey, message, link, metadata: { ...details, category } } };
}

// Scope both background jobs and web actions to a verified recipient.
// A failed notification must never cause a second delivery or a scraper retry.
async function activity(type, { orgId, userId, key, ...details }, db) {
  if (!orgId || !events[type]) return null;
  try {
    const prisma = db || require("../config/postgres").prisma;
    // Unsubscribes, complaints and hard bounces have no authenticated actor.
    if (type === "SUPPRESSION_SAVED" && !userId) {
      const owners = await prisma.user.findMany({
        where: { organizationId: orgId, role: { in: ["OWNER", "ADMIN"] } },
        select: { id: true },
      });
      return Promise.all(owners.map(owner =>
        activity(type, { ...details, orgId, userId: owner.id, key }, prisma)));
    }
    if (type === "CAMPAIGN_REPLY") {
      if (!details.campaignId || !details.conversationId) return null;
      const campaign = await prisma.workflow.findFirst({
        where: { id: Number(details.campaignId), orgId },
        select: { userId: true, name: true },
      });
      if (!campaign) return null;
      userId = campaign.userId;
      details.name = campaign.name;
    }
    const prepared = await prepareInApp(type, { orgId, userId, key, ...details }, prisma);
    return prepared ? await storeInApp(prisma, prepared.data, prepared.category) : null;
  } catch (err) {
    if (err?.code !== "P2002") {
      logger.warn("notification.activity_failed", { type, orgId, userId, code: err?.code || err?.name || "unknown" });
    }
    return null;
  }
}

module.exports = { activity, storeInApp, prepareInApp, publishInApp };
