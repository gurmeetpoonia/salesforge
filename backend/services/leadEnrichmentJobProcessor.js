const { prisma } = require("../config/postgres");
const leadEnrichmentService = require("./leadEnrichmentService");
const { recordActivity } = require("./leadActivityService");
const { incrementUsage } = require("./usageService");
const { recordAudit } = require("./auditService");
const { publish } = require("./webhookService");

const processLeadEnrichmentJob = async (queueJob) => {
  const { enrichmentJobId } = queueJob.data;

  const enrichmentJob = await prisma.leadEnrichmentJob.findUnique({
    where: { id: enrichmentJobId },
  });

  if (!enrichmentJob) {
    throw new Error(`Enrichment job ${enrichmentJobId} not found.`);
  }

  // Do not repeat an already completed job.
  if (enrichmentJob.status === "COMPLETED") {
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

  const lead = await prisma.lead.findFirst({
    where: {
      id: enrichmentJob.leadId,
      orgId: enrichmentJob.orgId,
    },
  });

  if (!lead) {
    throw new Error("Lead not found for this enrichment job.");
  }

  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: { progress: 20 },
  });

  await queueJob.updateProgress(20);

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

  const result = {
    enrichment: enrichmentPayload,
    appliedFields: Object.keys(fieldUpdates),
  };

  // Save the lead and job result together.
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        ...fieldUpdates,
        scoreDetails: updatedScoreDetails,
        engagement: updatedEngagement,
      },
    });

    await tx.leadEnrichmentJob.update({
      where: { id: enrichmentJobId },
      data: {
        status: "COMPLETED",
        progress: 100,
        result,
        error: null,
        completedAt: new Date(),
      },
    });
  });

  const appliedFields = Object.keys(fieldUpdates);
  const userId = enrichmentJob.userId;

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

    incrementUsage({
      userId,
      orgId: enrichmentJob.orgId,
      resource: "searches",
    }).catch(console.error);

    recordAudit({
      userId,
      orgId: enrichmentJob.orgId,
      action: "lead.enrich",
      entityType: "Lead",
      entityId: lead.id,
      metadata: {
        appliedFields,
        mailProvider: enrichmentPayload.verification.mailProvider,
      },
    }).catch(console.error);
  }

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