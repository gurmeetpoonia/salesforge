const { prisma } = require("../config/postgres");
const { AppError } = require("../middleware/errorHandler");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { recordAudit } = require("../services/auditService");
const { verifyUnsubscribeToken } = require("../utils/unsubscribeToken");
const { addSuppression, normalizeEmail } = require("../services/suppressionService");

// PUBLIC: GET /api/unsubscribe?token=... (validates only, no side effects)
const validateUnsubscribe = asyncHandler(async (req, res) => {
  const token = req.query.token || req.params.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered unsubscribe token.", 400);
  }
  return response.success(res, {
    valid: true,
    email: payload.email,
  });
});

// PUBLIC: POST /api/unsubscribe (executes unsubscribe)
const confirmUnsubscribe = asyncHandler(async (req, res) => {
  const token = req.body.token || req.query.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered unsubscribe token.", 400);
  }

  await addSuppression({
    orgId: payload.orgId,
    email: payload.email,
    reason: "UNSUBSCRIBED",
  });

  await prisma.emailEvent.create({
    data: {
      orgId: payload.orgId,
      type: "UNSUBSCRIBED",
      recipient: payload.email,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    },
  }).catch(() => {});

  return response.success(res, {
    unsubscribed: true,
    email: payload.email,
    message: "You have been unsubscribed and will no longer receive emails.",
  });
});

// PUBLIC: GET /api/suppressions/public/complaint (validate report-spam link)
const validateComplaint = asyncHandler(async (req, res) => {
  const token = req.query.token || req.params.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered report-spam token.", 400);
  }
  return response.success(res, { valid: true, email: payload.email });
});

// PUBLIC: POST /api/suppressions/public/complaint (immediately suppress recipient)
const confirmComplaint = asyncHandler(async (req, res) => {
  const token = req.body.token || req.query.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered report-spam token.", 400);
  }

  const category = String(req.body.category || "Spam complaint").trim().slice(0, 120);
  const details = String(req.body.details || "").trim().slice(0, 1000);

  await addSuppression({
    orgId: payload.orgId,
    email: payload.email,
    reason: "COMPLAINT",
  });

  await prisma.emailEvent.create({
    data: {
      orgId: payload.orgId,
      type: "COMPLAINED",
      recipient: payload.email,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
      metadata: {
        category,
        details: details || null,
      },
    },
  }).catch(() => {});

  return response.success(res, {
    complained: true,
    email: payload.email,
    category,
    details: details || null,
    message: "Your complaint has been recorded. This email address will no longer receive campaign emails.",
  });
});

// AUTH + ORG: GET /api/suppressions/stats
const stats = asyncHandler(async (req, res) => {
  const [total, grouped, recentEvents] = await Promise.all([
    prisma.suppression.count({ where: { orgId: req.orgId } }),
    prisma.suppression.groupBy({
      by: ["reason"],
      where: { orgId: req.orgId },
      _count: { _all: true },
    }),
    prisma.emailEvent.findMany({
      where: { orgId: req.orgId, type: "COMPLAINED" },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, recipient: true, metadata: true, createdAt: true },
    }).catch(() => []),
  ]);
  const counts = { BOUNCED: 0, UNSUBSCRIBED: 0, MANUAL_DNC: 0, COMPLAINT: 0 };
  for (const row of grouped) counts[row.reason] = row._count?._all ?? 0;
  const recentComplaints = (recentEvents || []).map((ev) => ({
    id: ev.id,
    email: ev.recipient,
    category: ev.metadata?.category || "Spam complaint",
    details: ev.metadata?.details || "",
    createdAt: ev.createdAt,
  }));
  return response.success(res, {
    total,
    complaintCount: counts.COMPLAINT,
    counts,
    recentComplaints,
  });
});

// AUTH + ORG: GET /api/suppressions
const list = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, search = "", reason } = req.query;
  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (pageNum - 1) * limitNum;

  const where = { orgId: req.orgId };
  if (search) {
    where.email = { contains: search.trim().toLowerCase(), mode: "insensitive" };
  }
  if (reason && ["UNSUBSCRIBED", "BOUNCED", "MANUAL_DNC", "COMPLAINT"].includes(reason)) {
    where.reason = reason;
  }

  const [items, total] = await Promise.all([
    prisma.suppression.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limitNum,
    }),
    prisma.suppression.count({ where }),
  ]);

  return response.paginated(res, items, total, pageNum, limitNum);
});

// AUTH + ORG: POST /api/suppressions
const addManual = asyncHandler(async (req, res) => {
  const { email, reason = "MANUAL_DNC" } = req.body;
  if (!email || !String(email).includes("@")) {
    throw new AppError("A valid email address is required.", 400);
  }

  const validReason = ["UNSUBSCRIBED", "BOUNCED", "MANUAL_DNC", "COMPLAINT"].includes(reason)
    ? reason
    : "MANUAL_DNC";

  const record = await addSuppression({
    orgId: req.orgId,
    email: normalizeEmail(email),
    reason: validReason,
    createdBy: req.user.id,
  });

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "suppression.add",
    entityType: "Suppression",
    entityId: record.id,
    metadata: { email: record.email, reason: record.reason },
  });

  return response.created(res, record);
});

// AUTH + ORG + ADMIN: DELETE /api/suppressions/:id
const remove = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.suppression.findFirst({
    where: { id, orgId: req.orgId },
  });
  if (!existing) {
    throw new AppError("Suppression entry not found.", 404);
  }

  await prisma.suppression.delete({ where: { id: existing.id } });

  await prisma.lead.updateMany({
    where: {
      orgId: req.orgId,
      email: { equals: existing.email, mode: "insensitive" },
    },
    data: { doNotContact: false },
  });

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "suppression.remove",
    entityType: "Suppression",
    entityId: existing.id,
    metadata: { email: existing.email },
  });

  await require("../services/activityNotifications").activity("SUPPRESSION_REMOVED", {
    userId: req.user.id, orgId: req.orgId, id: existing.id,
  }, prisma);
  return response.success(res, { message: "Suppression removed." });
});

// AUTH + ORG: PATCH /api/suppressions/lead/:leadId/dnc
const toggleLeadDnc = asyncHandler(async (req, res) => {
  const leadId = Number(req.params.leadId);
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, orgId: req.orgId },
  });
  if (!lead) {
    throw new AppError("Lead not found.", 404);
  }

  const nextState =
    typeof req.body.doNotContact === "boolean"
      ? req.body.doNotContact
      : !lead.doNotContact;

  if (nextState) {
    await addSuppression({
      orgId: req.orgId,
      email: lead.email,
      reason: "MANUAL_DNC",
      createdBy: req.user.id,
    });
  } else {
    const removed = await prisma.suppression.deleteMany({
      where: {
        orgId: req.orgId,
        email: normalizeEmail(lead.email),
      },
    });
    await prisma.lead.update({
      where: { id: lead.id },
      data: { doNotContact: false },
    });
    if (removed.count) await require("../services/activityNotifications").activity("SUPPRESSION_REMOVED", {
      userId: req.user.id, orgId: req.orgId, leadId: lead.id,
    }, prisma);
  }

  const updated = await prisma.lead.findUnique({ where: { id: lead.id } });
  return response.success(res, updated);
});

// AUTH + ORG: POST /api/suppressions/bulk
const addBulk = asyncHandler(async (req, res) => {
  const { emails, reason = "MANUAL_DNC" } = req.body || {};

  let rawList = [];
  if (Array.isArray(emails)) {
    rawList = emails;
  } else if (typeof emails === "string") {
    rawList = emails.split(/[\s,;]+/);
  } else {
    throw new AppError("Provide an array or comma/newline-separated list of emails.", 400);
  }

  const validReason = ["UNSUBSCRIBED", "BOUNCED", "MANUAL_DNC", "COMPLAINT"].includes(reason)
    ? reason
    : "MANUAL_DNC";

  const uniqueEmails = Array.from(
    new Set(
      rawList
        .map((e) => normalizeEmail(e))
        .filter((e) => e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    )
  );

  if (uniqueEmails.length === 0) {
    throw new AppError("No valid email addresses provided.", 400);
  }
  if (uniqueEmails.length > 500) {
    throw new AppError("Maximum 500 emails can be suppressed in a single bulk request.", 400);
  }

  const added = [];
  for (const email of uniqueEmails) {
    const record = await addSuppression({
      orgId: req.orgId,
      email,
      reason: validReason,
      createdBy: req.user.id,
    });
    added.push(record);
  }

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "suppression.bulk_add",
    entityType: "Suppression",
    metadata: { count: added.length, reason: validReason },
  });

  return response.created(res, {
    count: added.length,
    reason: validReason,
    items: added,
  });
});

module.exports = {
  validateUnsubscribe,
  confirmUnsubscribe,
  validateComplaint,
  confirmComplaint,
  stats,
  list,
  addManual,
  addBulk,
  remove,
  toggleLeadDnc,
};
