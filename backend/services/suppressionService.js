const { prisma } = require("../config/postgres");
const { signUnsubscribeToken } = require("../utils/unsubscribeToken");

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

const getSuppression = async (orgId, email) => {
  if (!orgId || !email) return null;
  return prisma.suppression.findUnique({
    where: {
      orgId_email: {
        orgId: Number(orgId),
        email: normalizeEmail(email),
      },
    },
  });
};

const isSuppressed = async (orgId, email) => {
  const record = await getSuppression(orgId, email);
  return Boolean(record);
};

const addSuppression = async ({ orgId, email, reason, createdBy = null }) => {
  const normalized = normalizeEmail(email);
  const numericOrgId = Number(orgId);

  const suppression = await prisma.suppression.upsert({
    where: {
      orgId_email: { orgId: numericOrgId, email: normalized },
    },
    create: {
      orgId: numericOrgId,
      email: normalized,
      reason,
      createdBy: createdBy ? Number(createdBy) : null,
    },
    update: {
      reason,
      ...(createdBy ? { createdBy: Number(createdBy) } : {}),
    },
  });

  // Stop active or paused sequences for this org + email
  await prisma.sequenceEnrollment.updateMany({
    where: {
      email: { equals: normalized, mode: "insensitive" },
      status: { in: ["ACTIVE", "PAUSED"] },
      sequence: { orgId: numericOrgId },
    },
    data: {
      status: reason === "BOUNCED" ? "BOUNCED" : "STOPPED",
      nextRunAt: null,
    },
  });

  // Mark matching lead as Do Not Contact
  await prisma.lead.updateMany({
    where: {
      orgId: numericOrgId,
      email: { equals: normalized, mode: "insensitive" },
    },
    data: { doNotContact: true },
  });

  await require("./activityNotifications").activity("SUPPRESSION_SAVED", {
    orgId: numericOrgId, userId: createdBy, id: suppression.id, reason,
    key: createdBy ? null : [suppression.id, reason],
  }, prisma);
  return suppression;
};

const handleBounce = async ({ orgId, email, bounceType = "hard" }) => {
  const type = String(bounceType || "hard").toLowerCase();
  // Soft bounces are NOT suppressed
  if (type === "soft" || type === "transient") {
    return { suppressed: false, reason: "soft_bounce" };
  }

  const record = await addSuppression({
    orgId,
    email,
    reason: "BOUNCED",
  });

  return { suppressed: true, record };
};

const appendUnsubscribeFooter = (html, { orgId, email, leadId = null }) => {
  if (!orgId || !email) return html;
  const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
  const token = signUnsubscribeToken({ orgId, email, leadId });
  const encodedToken = encodeURIComponent(token);
  const unsubscribeUrl = `${frontendUrl}/unsubscribe?token=${encodedToken}`;
  const complaintUrl = `${frontendUrl}/report-spam?token=${encodedToken}`;

  const footer = `
<div style="margin-top:32px;padding-top:20px;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#6b7280;text-align:center;">
  <p style="margin:0 0 12px 0;color:#6b7280;">Don't want to receive these emails?</p>
  <div>
    <a href="${unsubscribeUrl}" style="display:inline-block;margin:0 6px 8px 6px;padding:8px 16px;border-radius:6px;background-color:#f0fdfa;border:1px solid #14b8a6;color:#0f766e;font-size:12px;font-weight:600;text-decoration:none;">Unsubscribe</a>
    <a href="${complaintUrl}" style="display:inline-block;margin:0 6px 8px 6px;padding:8px 16px;border-radius:6px;background-color:#fef2f2;border:1px solid #f87171;color:#dc2626;font-size:12px;font-weight:600;text-decoration:none;">File Complaint</a>
  </div>
</div>`;

  return `${html}${footer}`;
};
module.exports = {
  normalizeEmail,
  getSuppression,
  isSuppressed,
  addSuppression,
  handleBounce,
  appendUnsubscribeFooter,
};