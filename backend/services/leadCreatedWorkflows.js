// Only the authoritative CRM lead-create path calls this automatic dispatcher.
// Other triggers and actions stay unwired; never wake up dormant email, webhook,
// campaign or mutation actions as a side effect of notification coverage.
const { prepareInApp, publishInApp } = require("./activityNotifications");

const eligible = (workflow) =>
  workflow && workflow.active &&
  workflow.trigger === "LEAD_CREATED" &&
  (workflow.conditions == null ||
    (typeof workflow.conditions === "object" &&
      !Array.isArray(workflow.conditions) && Object.keys(workflow.conditions).length === 0)) &&
  Array.isArray(workflow.actions) && workflow.actions.length > 0 &&
  workflow.actions.every((action) => action?.type === "NOTIFY_USER");

const validId = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;

async function notifyNewLeadWorkflows({ leadId, orgId, actorId }, db) {
  if (![leadId, orgId, actorId].every(validId)) return;
  try {
    const prisma = db || require("../config/postgres").prisma;
    const workflows = await prisma.workflow.findMany({
      where: { orgId, active: true, trigger: "LEAD_CREATED" },
      orderBy: { id: "asc" },
    });

    for (const candidate of workflows) {
      if (!eligible(candidate)) continue;
      try {
        const notes = await prisma.$transaction(async (tx) => {
          // For each workflow/lead pair, serialize concurrent attempts using
          // the same persisted PostgreSQL transaction lock namespace.
          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(
              hashtext('salesforge.lead_created_workflow:' || CAST(${candidate.id} AS text)),
              CAST(${leadId} AS integer)
            )::text
          `;
          const workflow = await tx.workflow.findFirst({
            where: { id: candidate.id, orgId, active: true, trigger: "LEAD_CREATED" },
          });
          if (!eligible(workflow)) return [];
          const lead = await tx.lead.findFirst({
            where: { id: leadId, orgId, addedById: actorId },
            select: { id: true },
          });
          if (!lead) return [];

          const prior = await tx.workflowRun.findFirst({
            where: { workflowId: workflow.id, trigger: "LEAD_CREATED", entityType: "LEAD", entityId: leadId },
            select: { id: true },
          });
          if (prior) return [];

          const log = [];
          const written = [];
          const completedAt = new Date();
          for (const [index, action] of workflow.actions.entries()) {
            const userId = typeof action.userId === "string" && /^\d+$/.test(action.userId)
              ? Number(action.userId) : action.userId;
            const prepared = validId(userId) && await prepareInApp("WORKFLOW", {
              orgId, userId, leadId,
              key: ["lead-created", workflow.id, leadId, index],
              workflowId: workflow.id, workflow: workflow.name,
              message: typeof action.message === "string" && action.message.trim()
                ? action.message.trim() : "Workflow notification",
            }, tx);
            if (!prepared) {
              log.push({ action: "NOTIFY_USER", status: "skipped", reason: "recipient unavailable or notifications disabled" });
              continue;
            }
            const row = await tx.notification.create({ data: prepared.data });
            written.push({ row, category: prepared.category });
            log.push({ action: "NOTIFY_USER", status: "ok" });
          }

          await tx.workflowRun.create({
            data: {
              workflowId: workflow.id, trigger: "LEAD_CREATED", entityType: "LEAD",
              entityId: leadId, status: "completed", log, completedAt,
            },
          });
          await tx.workflow.update({
            where: { id: workflow.id }, data: { runCount: { increment: 1 }, lastRunAt: completedAt },
          });
          return written;
        });

        // Never deliver a live event for a row that could still roll back.
        for (const { row, category } of notes) publishInApp(row, category);
      } catch (err) {
        console.warn("Lead-created workflow notification failed", candidate.id, err.code || err.name);
      }
    }
  } catch (err) {
    console.warn("Lead-created workflow lookup failed", err.code || err.name);
  }
}

module.exports = { notifyNewLeadWorkflows };
