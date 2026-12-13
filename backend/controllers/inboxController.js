// Inbox: every campaign email that was sent to a lead (HR contact), with the replies we received.
// Nothing new is stored in a table: it reads the existing email_events rows
// (SENT, REPLIED, OPENED, CLICKED, BOUNCED) and joins them by messageId.
const { prisma } = require("../config/postgres");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const logger = require("../utils/logger");
const { pollOnce, getConfig } = require("../services/replyDetectionService");

const PREVIEW_CHARS = 180;
const STATUSES = ["all", "replied", "waiting", "bounced"];

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const asMeta = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const preview = (text) => {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
};

// Only campaign emails (they carry a numeric campaignId in the SENT event's metadata).
const campaignSentWhere = (orgId, campaignId) => {
  const and = [{ metadata: { path: ["campaignId"], gt: 0 } }];
  if (campaignId) and.push({ metadata: { path: ["campaignId"], equals: campaignId } });
  return { orgId, type: "SENT", AND: and };
};

const messageIdsOf = async (orgId, type) => {
  const rows = await prisma.emailEvent.findMany({
    where: { orgId, type, messageId: { not: null } },
    select: { messageId: true },
    distinct: ["messageId"],
  });
  return rows.map((r) => r.messageId);
};

const toReply = (ev, full) => {
  const meta = asMeta(ev.metadata);
  // replyText: saved by the mailbox reader. body: saved by webhook / manually logged replies.
  const text = meta.replyText ? String(meta.replyText) : typeof meta.body === "string" ? meta.body : "";
  const analysis = meta.replyIntelligence && typeof meta.replyIntelligence === "object" ? meta.replyIntelligence : null;
  return {
    id: ev.id,
    from: ev.recipient,
    subject: meta.replySubject || ev.subject || null,
    repliedAt: meta.repliedAt || ev.createdAt,
    hasText: Boolean(text),
    text: full ? text : preview(text),
    analysis: full ? analysis : undefined,
  };
};

// Turns SENT rows into API items, adding replies, opens/clicks, lead and campaign names.
const buildItems = async (orgId, rows, { full = false, db = prisma } = {}) => {
  if (!rows.length) return [];
  const messageIds = rows.map((r) => r.messageId).filter(Boolean);
  const leadIds = [...new Set(rows.map((r) => asMeta(r.metadata).leadId).filter(Boolean))];
  const campaignIds = [...new Set(rows.map((r) => asMeta(r.metadata).campaignId).filter(Boolean))];
  const recipients = [...new Set(rows.map((r) => r.recipient))];

  const [events, leads, campaigns] = await Promise.all([
    messageIds.length
      ? db.emailEvent.findMany({
          where: { orgId, messageId: { in: messageIds }, type: { in: ["REPLIED", "OPENED", "CLICKED", "BOUNCED"] } },
          orderBy: { createdAt: "asc" },
          select: { id: true, type: true, messageId: true, recipient: true, subject: true, metadata: true, createdAt: true },
        })
      : [],
    db.lead.findMany({
      where: { orgId, OR: [{ id: { in: leadIds } }, { email: { in: recipients } }] },
      select: { id: true, name: true, email: true, companyName: true, jobTitle: true },
    }),
    campaignIds.length
      ? db.workflow.findMany({ where: { orgId, id: { in: campaignIds } }, select: { id: true, name: true } })
      : [],
  ]);

  const byMessage = new Map();
  for (const ev of events) {
    if (!byMessage.has(ev.messageId)) byMessage.set(ev.messageId, []);
    byMessage.get(ev.messageId).push(ev);
  }
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const leadByEmail = new Map(leads.map((l) => [String(l.email).toLowerCase(), l]));
  const campaignById = new Map(campaigns.map((c) => [c.id, c.name]));

  return rows.map((row) => {
    const meta = asMeta(row.metadata);
    const related = byMessage.get(row.messageId) || [];
    const replies = related.filter((e) => e.type === "REPLIED").map((e) => toReply(e, full));
    const bounced = related.some((e) => e.type === "BOUNCED");
    const lead = leadById.get(meta.leadId) || leadByEmail.get(String(row.recipient).toLowerCase()) || null;
    const status = replies.length ? "replied" : bounced ? "bounced" : "waiting";
    const body = meta.emailBody ? String(meta.emailBody) : "";
    return {
      id: row.id,
      messageId: row.messageId,
      recipient: row.recipient,
      leadId: lead ? lead.id : meta.leadId || null,
      leadName: lead ? lead.name : null,
      company: lead ? lead.companyName : null,
      jobTitle: lead ? lead.jobTitle : null,
      campaignId: meta.campaignId || null,
      campaignName: campaignById.get(meta.campaignId) || row.subject || null,
      step: Number.isInteger(meta.step) ? meta.step + 1 : null,
      subject: meta.emailSubject || row.subject || "(no subject)",
      hasBody: Boolean(body),
      body: full ? body : undefined,
      bodyPreview: preview(body),
      sentAt: row.createdAt,
      status,
      opened: related.some((e) => e.type === "OPENED"),
      clicked: related.some((e) => e.type === "CLICKED"),
      replyCount: replies.length,
      lastReplyAt: replies.length ? replies[replies.length - 1].repliedAt : null,
      replies,
    };
  });
};

// GET /api/inbox?status=all|replied|waiting|bounced&campaignId=&q=&page=&limit=
const list = asyncHandler(async (req, res) => {
  const orgId = req.orgId;
  const page = clamp(parseInt(req.query.page, 10) || 1, 1, 10000);
  const limit = clamp(parseInt(req.query.limit, 10) || 25, 1, 100);
  const status = STATUSES.includes(req.query.status) ? req.query.status : "all";
  const campaignId = Number(req.query.campaignId) > 0 ? Number(req.query.campaignId) : null;
  const q = String(req.query.q || "").trim().slice(0, 100);

  const [repliedIds, bouncedAll] = await Promise.all([messageIdsOf(orgId, "REPLIED"), messageIdsOf(orgId, "BOUNCED")]);
  const repliedSet = new Set(repliedIds);
  const bouncedIds = bouncedAll.filter((id) => !repliedSet.has(id));

  const base = campaignSentWhere(orgId, campaignId);
  const where = { ...base, AND: [...base.AND] };
  if (status === "replied") where.AND.push({ messageId: { in: repliedIds } });
  if (status === "bounced") where.AND.push({ messageId: { in: bouncedIds } });
  if (status === "waiting") where.AND.push({ messageId: { notIn: [...repliedIds, ...bouncedIds] } });

  if (q) {
    const matchingLeads = await prisma.lead.findMany({
      where: {
        orgId,
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { companyName: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { email: true },
      take: 200,
    });
    where.AND.push({
      OR: [
        { recipient: { contains: q, mode: "insensitive" } },
        { subject: { contains: q, mode: "insensitive" } },
        ...(matchingLeads.length ? [{ recipient: { in: matchingLeads.map((l) => l.email) } }] : []),
      ],
    });
  }

  const [rows, total, sentTotal, repliedTotal, bouncedTotal] = await Promise.all([
    prisma.emailEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
    prisma.emailEvent.count({ where }),
    prisma.emailEvent.count({ where: base }),
    prisma.emailEvent.count({ where: { ...base, AND: [...base.AND, { messageId: { in: repliedIds } }] } }),
    prisma.emailEvent.count({ where: { ...base, AND: [...base.AND, { messageId: { in: bouncedIds } }] } }),
  ]);

  const items = await buildItems(orgId, rows);
  const cfg = getConfig();
  return response.success(res, {
    items,
    pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), hasMore: page * limit < total },
    summary: {
      sent: sentTotal,
      replied: repliedTotal,
      bounced: bouncedTotal,
      waiting: Math.max(0, sentTotal - repliedTotal - bouncedTotal),
      replyRate: sentTotal ? Math.round((repliedTotal / sentTotal) * 1000) / 10 : 0,
    },
    replyDetection: { enabled: !cfg.disabled && Boolean(cfg.user && cfg.pass) },
  });
});

// GET /api/inbox/:id  (one sent email with its full body and replies)
const get = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return response.error(res, "Invalid email id", 400);
  const row = await prisma.emailEvent.findFirst({ where: { ...campaignSentWhere(req.orgId, null), id } });
  if (!row) return response.error(res, "Email not found", 404);
  const [item] = await buildItems(req.orgId, [row], { full: true });
  return response.success(res, item);
});

// POST /api/inbox/sync  (check the mailbox for new replies right now)
let syncing = false;
const sync = asyncHandler(async (req, res) => {
  const config = getConfig();
  if (config.disabled) return response.error(res, "Reply detection is turned off (REPLY_DETECTION=off).", 409);
  if (!config.user || !config.pass) {
    return response.error(res, "Mailbox not connected. Set SMTP_USER and SMTP_PASS (or IMAP_USER and IMAP_PASS) in backend/.env.", 409);
  }
  if (syncing) return response.success(res, { alreadyRunning: true, scanned: 0, recorded: 0 });
  syncing = true;
  try {
    const stats = await pollOnce({ prisma, config });
    return response.success(res, { alreadyRunning: false, ...stats });
  } catch (err) {
    logger.warn("inbox.sync_failed", { error: err.message });
    return response.error(res, `Could not read the mailbox: ${err.message}`, 502);
  } finally {
    syncing = false;
  }
});

module.exports = { list, get, sync, buildItems, campaignSentWhere };
