const { prisma } = require("../config/postgres");
const { signUnsubscribeToken } = require("../utils/unsubscribeToken");

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

const STOP_EVENT_TYPES = ["UNSUBSCRIBED", "COMPLAINED", "BOUNCED", "REPLIED"];

const isSoftBounceEvent = (event) =>
  event?.type === "BOUNCED" &&
  ["soft", "transient"].includes(
    String(event.metadata?.bounceType || event.metadata?.type || "").toLowerCase()
  );

const describeSuppressionReason = (reason) => {
  switch (reason) {
    case "UNSUBSCRIBED":
      return "Lead unsubscribed from campaign emails";
    case "BOUNCED":
      return "Email bounced by recipient mail server";
    case "COMPLAINT":
    case "COMPLAINED":
      return "Lead filed a spam complaint";
    case "MANUAL_DNC":
      return "Lead is on the suppression / Do-Not-Contact list";
    case "REPLIED":
      return "Lead replied — automated campaign emails stopped";
    default:
      return "Lead is ineligible for campaign emails";
  }
};

const getSuppression = async (orgId, email) => {
  if (!orgId || !email) return null;
  if (!prisma.suppression?.findUnique) return null;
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

/**
 * Single source of truth for campaign email send eligibility.
 * Called at enrollment/activation AND re-checked at the exact moment of sending
 * so leads who unsubscribe, get suppressed/marked DNC, reply, or hard-bounce
 * after scheduling are always skipped.
 */
const checkCampaignSendEligibility = async ({
  orgId,
  email,
  leadId = null,
  lead = null,
  freshLeadCheck = true,
} = {}) => {
  const numericOrgId = Number(orgId);
  const normalizedEmail = normalizeEmail(email || lead?.email);

  if (!normalizedEmail) {
    return {
      eligible: false,
      reason: "MISSING_EMAIL",
      enrollmentStatus: "STOPPED",
      detail: "Recipient email is missing",
    };
  }

  // 1. Check Suppression list for org + normalized email
  const suppression = await getSuppression(numericOrgId, normalizedEmail);
  if (suppression) {
    return {
      eligible: false,
      reason: suppression.reason,
      enrollmentStatus: suppression.reason === "BOUNCED" ? "BOUNCED" : "STOPPED",
      detail: describeSuppressionReason(suppression.reason),
    };
  }

  // 2. Check Lead.doNotContact (fresh DB lookup at send time catches mid-schedule updates)
  let doNotContact = Boolean(lead?.doNotContact);
  let alternateEmail = normalizeEmail(lead?.email);

  if (freshLeadCheck && numericOrgId && prisma.lead?.findFirst) {
    const freshLead = await prisma.lead.findFirst({
      where: leadId
        ? { id: Number(leadId), orgId: numericOrgId }
        : { orgId: numericOrgId, email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true, email: true, doNotContact: true },
    });

    if (freshLead) {
      doNotContact = Boolean(freshLead.doNotContact);
      if (freshLead.email) {
        alternateEmail = normalizeEmail(freshLead.email);
      }
    }
  }

  if (doNotContact) {
    return {
      eligible: false,
      reason: "MANUAL_DNC",
      enrollmentStatus: "STOPPED",
      detail: describeSuppressionReason("MANUAL_DNC"),
    };
  }

  // If the lead's current email differs from enrollment.email, check its suppression too
  if (alternateEmail && alternateEmail !== normalizedEmail) {
    const altSuppression = await getSuppression(numericOrgId, alternateEmail);
    if (altSuppression) {
      return {
        eligible: false,
        reason: altSuppression.reason,
        enrollmentStatus: altSuppression.reason === "BOUNCED" ? "BOUNCED" : "STOPPED",
        detail: describeSuppressionReason(altSuppression.reason),
      };
    }
  }

  // 3. Check EmailEvent history (case-insensitive) for UNSUBSCRIBED / COMPLAINED / hard BOUNCED / REPLIED
  if (numericOrgId && (prisma.emailEvent?.findMany || prisma.emailEvent?.findFirst)) {
    const emailsToCheck =
      alternateEmail && alternateEmail !== normalizedEmail
        ? [normalizedEmail, alternateEmail]
        : [normalizedEmail];

    const emailFilters = emailsToCheck.map((addr) => ({
      recipient: { equals: addr, mode: "insensitive" },
    }));

    const where = {
      orgId: numericOrgId,
      type: { in: STOP_EVENT_TYPES },
      ...(emailFilters.length === 1 ? emailFilters[0] : { OR: emailFilters }),
    };

    const events = prisma.emailEvent.findMany
      ? await prisma.emailEvent.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: 25,
          select: { type: true, metadata: true, recipient: true, createdAt: true },
        })
      : [await prisma.emailEvent.findFirst({ where, orderBy: { createdAt: "desc" } })].filter(Boolean);

    const blockingEvent = (events || []).find((ev) => ev && !isSoftBounceEvent(ev));
    if (blockingEvent) {
      if (blockingEvent.type === "UNSUBSCRIBED") {
        return {
          eligible: false,
          reason: "UNSUBSCRIBED",
          enrollmentStatus: "STOPPED",
          detail: describeSuppressionReason("UNSUBSCRIBED"),
        };
      }
      if (blockingEvent.type === "COMPLAINED") {
        return {
          eligible: false,
          reason: "COMPLAINT",
          enrollmentStatus: "STOPPED",
          detail: describeSuppressionReason("COMPLAINT"),
        };
      }
      if (blockingEvent.type === "BOUNCED") {
        return {
          eligible: false,
          reason: "BOUNCED",
          enrollmentStatus: "BOUNCED",
          detail: describeSuppressionReason("BOUNCED"),
        };
      }
      if (blockingEvent.type === "REPLIED") {
        return {
          eligible: false,
          reason: "REPLIED",
          enrollmentStatus: "REPLIED",
          detail: describeSuppressionReason("REPLIED"),
        };
      }
    }
  }

  return {
    eligible: true,
    reason: null,
    enrollmentStatus: null,
    detail: null,
  };
};

/**
 * Batch filter for audience previews and pre-launch counts.
 */
const filterEligibleCampaignLeads = async (leads, orgId) => {
  if (!Array.isArray(leads) || leads.length === 0) {
    return { eligible: [], excluded: [] };
  }

  const numericOrgId = Number(orgId);
  const emails = Array.from(
    new Set(leads.map((l) => normalizeEmail(l?.email)).filter(Boolean))
  );
  const leadIds = Array.from(
    new Set(leads.map((l) => Number(l?.id)).filter((id) => Number.isInteger(id) && id > 0))
  );

  const [suppressions, dncLeads, stopEvents] = await Promise.all([
    numericOrgId && emails.length && prisma.suppression?.findMany
      ? prisma.suppression.findMany({
          where: { orgId: numericOrgId, email: { in: emails } },
          select: { email: true, reason: true },
        })
      : [],
    numericOrgId && leadIds.length && prisma.lead?.findMany
      ? prisma.lead.findMany({
          where: { orgId: numericOrgId, id: { in: leadIds }, doNotContact: true },
          select: { id: true },
        })
      : [],
    numericOrgId && emails.length && prisma.emailEvent?.findMany
      ? prisma.emailEvent.findMany({
          where: {
            orgId: numericOrgId,
            type: { in: STOP_EVENT_TYPES },
            OR: emails.map((addr) => ({
              recipient: { equals: addr, mode: "insensitive" },
            })),
          },
          orderBy: { createdAt: "desc" },
          select: { recipient: true, type: true, metadata: true },
        })
      : [],
  ]);

  const suppressionByEmail = new Map(
    (suppressions || []).map((s) => [normalizeEmail(s.email), s.reason])
  );
  const dncLeadIds = new Set((dncLeads || []).map((l) => Number(l.id)));
  const eventByEmail = new Map();
  for (const ev of stopEvents || []) {
    if (!ev || isSoftBounceEvent(ev)) continue;
    const key = normalizeEmail(ev.recipient);
    if (key && !eventByEmail.has(key)) {
      eventByEmail.set(key, ev.type);
    }
  }

  const eligible = [];
  const excluded = [];

  for (const lead of leads) {
    const email = normalizeEmail(lead?.email);
    if (!email) {
      excluded.push({ lead, reason: "MISSING_EMAIL", detail: "Recipient email is missing" });
      continue;
    }

    const supReason = suppressionByEmail.get(email);
    if (supReason) {
      excluded.push({ lead, reason: supReason, detail: describeSuppressionReason(supReason) });
      continue;
    }

    if (lead?.doNotContact || dncLeadIds.has(Number(lead?.id))) {
      excluded.push({ lead, reason: "MANUAL_DNC", detail: describeSuppressionReason("MANUAL_DNC") });
      continue;
    }

    const evType = eventByEmail.get(email);
    if (evType) {
      const mappedReason = evType === "COMPLAINED" ? "COMPLAINT" : evType;
      excluded.push({
        lead,
        reason: mappedReason,
        detail: describeSuppressionReason(mappedReason),
      });
      continue;
    }

    eligible.push(lead);
  }

  return { eligible, excluded };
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
  STOP_EVENT_TYPES,
  isSoftBounceEvent,
  describeSuppressionReason,
  getSuppression,
  isSuppressed,
  addSuppression,
  handleBounce,
  checkCampaignSendEligibility,
  filterEligibleCampaignLeads,
  appendUnsubscribeFooter,
};