const { prisma } = require("../config/postgres");
const { UnrecoverableError } = require("bullmq");
const leadEnrichmentService = require("./leadEnrichmentService");
const { recordActivity } = require("./leadActivityService");
const { incrementUsage } = require("./usageService");
const { recordAudit } = require("./auditService");
const { publish } = require("./webhookService");
const { activity } = require("./activityNotifications");

const notifyCompletion = (job, result) => activity("LEAD_ENRICHED", {
  orgId: job.orgId,
  userId: job.userId,
  leadId: job.leadId,
  jobId: job.id,
  key: job.id,
  count: result?.appliedFields?.length ?? 0,
  // Not configured or not found differs from a configured source failing.
  partial: Object.values(result?.enrichment?.sources || {}).some(
    (source) => source?.configured && ["error", "empty_response"].includes(source.status)
  ),
}, prisma);

const processLeadEnrichmentJob = async (queueJob) => {
  const { enrichmentJobId } = queueJob.data;

  const enrichmentJob = await prisma.leadEnrichmentJob.findUnique({
    where: { id: enrichmentJobId },
  });

  if (!enrichmentJob) {
    throw new UnrecoverableError(
      `Enrichment job ${enrichmentJobId} not found.`
    );
  }

  // Do not repeat an already completed job.
  if (enrichmentJob.status === "COMPLETED") {
    // Recover an alert if the worker stopped between saving the result and notifying.
    await notifyCompletion(enrichmentJob, enrichmentJob.result);
    return enrichmentJob.result;
  }

  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: {
      status: "PROCESSING",
      progress: 10,
      startedAt: enrichmentJob.startedAt || new Date(),
      error: null,
    },
  });

  await queueJob.updateProgress(10);

  // Verify that the lead belongs to the same organization.
  const lead = await prisma.lead.findFirst({
    where: {
      id: enrichmentJob.leadId,
      orgId: enrichmentJob.orgId,
    },
  });

  if (!lead) {
    throw new UnrecoverableError(
      "Lead not found for this enrichment job."
    );
  }

  if (!lead.email) {
    throw new UnrecoverableError(
      "Lead with a valid email is required for enrichment."
    );
  }

  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: { progress: 20 },
  });

  await queueJob.updateProgress(20);

  // Run enrichment.
  const { fieldUpdates, enrichmentPayload } =
    await leadEnrichmentService.enrichLeadRecord(lead);

  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: { progress: 80 },
  });

  await queueJob.updateProgress(80);

  const existingScoreDetails =
    lead.scoreDetails &&
    typeof lead.scoreDetails === "object" &&
    !Array.isArray(lead.scoreDetails)
      ? lead.scoreDetails
      : {};

  const existingEngagement =
    lead.engagement &&
    typeof lead.engagement === "object" &&
    !Array.isArray(lead.engagement)
      ? lead.engagement
      : {};

  const updatedScoreDetails = {
    ...existingScoreDetails,
    enrichment: enrichmentPayload,
  };

  const updatedEngagement = {
    ...existingEngagement,
    lastEnrichedAt: enrichmentPayload.enrichedAt,
  };

  const appliedFields = Object.keys(fieldUpdates);

  const result = {
    enrichment: enrichmentPayload,
    appliedFields,
  };

  // Save the enriched lead first.
  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      ...fieldUpdates,
      scoreDetails: updatedScoreDetails,
      engagement: updatedEngagement,
    },
  });

  const userId = enrichmentJob.userId;

  // Record lead activity.
  if (userId) {
    recordActivity({
      leadId: lead.id,
      userId,
      orgId: enrichmentJob.orgId,
      type: "UPDATED",
      title: "Lead intelligence enriched",
      body: appliedFields.length
        ? `Updated ${appliedFields.length} field(s): ${appliedFields.join(", ")}. Mail deliverability: ${enrichmentPayload.verification.emailDeliverability}.`
        : `Verified domain and email deliverability: ${enrichmentPayload.verification.emailDeliverability}.`,
      metadata: {
        enrichment: {
          status: enrichmentPayload.status,
          sources: enrichmentPayload.sources,
          verification: enrichmentPayload.verification,
        },
      },
    }).catch(console.error);

    // Await usage tracking before completing the job.
    try {
      await incrementUsage({
        userId,
        orgId: enrichmentJob.orgId,
        resource: "searches",
      });
    } catch (error) {
      console.error("[Enrichment:Usage] Could not increment usage:", error);
    }
  }

  // Await audit logging before marking the job completed.
  await recordAudit({
    userId,
    orgId: enrichmentJob.orgId,
    action: "lead.enrich",
    entityType: "Lead",
    entityId: lead.id,
    metadata: {
      appliedFields,
      mailProvider: enrichmentPayload.verification.mailProvider,
    },
  });

  // Mark the job completed only after audit logging.
  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: {
      status: "COMPLETED",
      progress: 100,
      result,
      error: null,
      completedAt: new Date(),
    },
  });

  await notifyCompletion(enrichmentJob, result);

  // Publish the lead update event.
  publish({
    orgId: enrichmentJob.orgId,
    event: "LEAD_UPDATED",
    payload: {
      leadId: lead.id,
      action: "enriched",
    },
  }).catch(console.error);

  await queueJob.updateProgress(100);

  return result;
};

module.exports = { processLeadEnrichmentJob };