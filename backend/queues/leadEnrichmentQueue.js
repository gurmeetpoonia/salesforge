const { Queue, Worker } = require("bullmq");
const { bullmqConnection } = require("../config/redis");
const { prisma } = require("../config/postgres");
const { processLeadEnrichmentJob } = require("../services/leadEnrichmentJobProcessor");
const { activity } = require("../services/activityNotifications");

const QUEUE_NAME = "lead-enrichment-queue";

const leadEnrichmentQueue = new Queue(QUEUE_NAME, {
  connection: bullmqConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000,
    },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800 },
  },
});

const worker = new Worker(
  QUEUE_NAME,
  processLeadEnrichmentJob,
  {
    connection: bullmqConnection,
    concurrency: 3,
  }
);

worker.on("completed", (job) => {
  console.log(`Lead enrichment job ${job.id} completed.`);
});

worker.on("failed", async (job, error) => {
  console.error(`Lead enrichment job ${job?.id} failed:`, error.message);

  if (!job) return;

  const isPermanentError = error.name === "UnrecoverableError";
  const attemptsExhausted =
    job.attemptsMade >= (job.opts.attempts || 1);

  if (!isPermanentError && !attemptsExhausted) {
    return;
  }

  const enrichmentJobId = job.data?.enrichmentJobId;

  if (!enrichmentJobId) return;

  try {
    const updated = await prisma.leadEnrichmentJob.updateMany({
      where: {
        id: enrichmentJobId,
        status: { in: ["QUEUED", "PROCESSING"] },
      },
      data: {
        status: "FAILED",
        error: error.message,
      },
    });
    if (!updated.count) return;

    const failed = await prisma.leadEnrichmentJob.findFirst({
      where: { id: enrichmentJobId, status: "FAILED" },
      select: { id: true, orgId: true, userId: true, leadId: true },
    });
    if (!failed) return;
    // Resolve scope from the persisted job. Never expose raw provider errors in the bell.
    await activity("LEAD_ENRICHMENT_FAILED", {
      orgId: failed.orgId, userId: failed.userId, leadId: failed.leadId,
      jobId: failed.id, key: failed.id,
    }, prisma);
  } catch (dbError) {
    console.error("Could not update failed enrichment job:", dbError);
  }
});

worker.on("error", (error) => {
  console.error("Lead enrichment worker error:", error);
});

const enqueueLeadEnrichmentJob = async (enrichmentJobId) => {
  const jobId = `lead-enrichment-${enrichmentJobId}`;

  const existingJob = await leadEnrichmentQueue.getJob(jobId);

  if (existingJob) {
    const state = await existingJob.getState();

    if (["waiting", "active", "delayed", "completed"].includes(state)) {
      return existingJob;
    }

    if (state === "failed") {
      await existingJob.remove();
    }
  }

  const job = await leadEnrichmentQueue.add(
    "enrich-lead",
    { enrichmentJobId },
    { jobId }
  );

  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: { bullmqJobId: job.id },
  });

  return job;
};

// Recover database jobs after a server restart.
const recoverPendingEnrichmentJobs = async () => {
  const pendingJobs = await prisma.leadEnrichmentJob.findMany({
    where: {
      status: { in: ["QUEUED", "PROCESSING"] },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const pendingJob of pendingJobs) {
    try {
      await enqueueLeadEnrichmentJob(pendingJob.id);

      console.log(
        `Recovered lead enrichment job ${pendingJob.id}.`
      );
    } catch (error) {
      console.error(
        `Could not recover enrichment job ${pendingJob.id}:`,
        error
      );
    }
  }

  return pendingJobs.length;
};

module.exports = {
  leadEnrichmentQueue,
  enqueueLeadEnrichmentJob,
  recoverPendingEnrichmentJobs,
  worker,
};