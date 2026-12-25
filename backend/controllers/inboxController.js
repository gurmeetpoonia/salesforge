// Inbox: every campaign email that was sent to a lead (HR contact), with the replies we received.
// Nothing new is stored in a table: it reads the existing email_events rows
// (SENT, REPLIED, OPENED, CLICKED, BOUNCED) and joins them by messageId.
//
// Per conversation the Inbox page also needs a few small facts. They are saved inside the
// metadata of the REPLIED rows, so no database migration is needed:
//   readAt   - when a person opened the conversation (no readAt = unread)
//   label    - intent chosen by hand (Interested, Meeting request ...)
//   replyIntelligence - AI / keyword analysis of the reply (created when the conversation is opened)
// Replies written on the Inbox page are saved in the metadata of the original SENT row (metadata.outbound),
// not as new SENT rows, so the "emails sent" numbers of campaigns and analytics stay correct.
const { prisma } = require("../config/postgres");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const logger = require("../utils/logger");
const inboxQuery = require("../services/inboxQuery");
const { cleanMailText } = require("../utils/mailText");
const { fillPlaceholders } = require("../utils/draftFill");
const { syncNow, getStatus, verifyConnection, getConfig } = require("../services/replyDetectionService");
const { INTENTS, effectiveIntent, fallbackSuggestedReply } = require("../utils/replyIntent");

const PREVIEW_CHARS = 180;
const STATUSES = ["all", "replied", "waiting", "bounced"];
const TABS = ["all", "unread", "interested", "meeting"];
const MAX_REPLY_CHARS = 5000;
const MAX_OUTBOUND_KEPT = 50;
const SYNC_COOLDOWN_MS = 10000;

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const asMeta = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const preview = (text) => {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
};
const replyTextOf = (meta) =>
  meta.replyText ? String(meta.replyText) : typeof meta.body === "string" ? meta.body : "";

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

// ---- State of one conversation, from its REPLIED rows (oldest first) ----
const replyStateOf = (replyEvents) => {
  let unread = false;
  let label = null;
  let analysis = null;
  let text = "";
  for (const ev of replyEvents) {
    const meta = asMeta(ev.metadata);
    if (!meta.readAt) unread = true;
    if (meta.label !== undefined) label = meta.label || null;
    if (meta.replyIntelligence && typeof meta.replyIntelligence === "object") analysis = meta.replyIntelligence;
    const t = replyTextOf(meta);
    if (t) text = t;
  }
  const intent = replyEvents.length ? effectiveIntent({ label, analysis, text }) : null;
  return { unread, label, analysis, text, intent };
};

// messageId -> state, for every replied conversation of the organization.
const repliedIndex = async (orgId, db = prisma) => {
  const events = await db.emailEvent.findMany({
    where: { orgId, type: "REPLIED", messageId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, messageId: true, metadata: true },
    take: 5000,
  });
  const grouped = new Map();
  for (const ev of events) {
    if (!grouped.has(ev.messageId)) grouped.set(ev.messageId, []);
    grouped.get(ev.messageId).push(ev);
  }
  const index = new Map();
  for (const [messageId, list] of grouped) index.set(messageId, replyStateOf(list));
  return index;
};

const toReply = (ev, full) => {
  const meta = asMeta(ev.metadata);
  // replyText: saved by the mailbox reader. body: saved by webhook / manually logged replies.
  const text = replyTextOf(meta);
  const analysis = meta.replyIntelligence && typeof meta.replyIntelligence === "object" ? meta.replyIntelligence : null;
  return {
    id: ev.id,
    from: meta.from || ev.recipient,
    subject: meta.replySubject || ev.subject || null,
    repliedAt: meta.repliedAt || ev.createdAt,
    read: Boolean(meta.readAt),
    hasText: Boolean(text),
    text: full ? text : preview(text),
    analysis: full ? analysis : undefined,
  };
};

const toOutgoing = (o, index) => ({
  id: o.id || `out-${index}`,
  to: o.to || null,
  subject: o.subject || null,
  text: typeof o.text === "string" ? o.text : "",
  sentAt: o.sentAt || null,
  sentBy: o.sentByName || null,
});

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
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        companyName: true,
        jobTitle: true,
        location: true,
        industry: true,
        companySize: true,
        status: true,
        score: true,
      },
    }),
    campaignIds.length
      ? db.workflow.findMany({ where: { orgId, id: { in: campaignIds } }, select: full ? { id: true, name: true, actions: true } : { id: true, name: true } })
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
  const draftById = new Map(
    campaigns.map((c) => {
      const acts = Array.isArray(c.actions) ? c.actions : [];
      const a = acts.find((x) => x && x.type === "SEND_EMAIL") || acts[0];
      return [c.id, a && typeof a.body === "string" ? a.body : ""];
    })
  );

  return rows.map((row) => {
    const meta = asMeta(row.metadata);
    const related = byMessage.get(row.messageId) || [];
    const replyEvents = related.filter((e) => e.type === "REPLIED");
    const replies = replyEvents.map((e) => toReply(e, full));
    const bounced = related.some((e) => e.type === "BOUNCED");
    const lead = leadById.get(meta.leadId) || leadByEmail.get(String(row.recipient).toLowerCase()) || null;
    const status = replies.length ? "replied" : bounced ? "bounced" : "waiting";
    // Plain text for the page: stored drafts may still hold <br> / <p> tags.
    let body = meta.emailBody ? cleanMailText(meta.emailBody) : "";
    let bodySource = body ? "sent" : "none";
    // Sent before the text was saved: show the campaign draft (placeholders filled from the lead).
    if (!body && full && draftById.get(meta.campaignId)) {
      body = fillPlaceholders(cleanMailText(draftById.get(meta.campaignId)), {
        name: lead && lead.name,
        company: lead && lead.companyName,
        jobTitle: lead && lead.jobTitle,
      });
      bodySource = body ? "campaign_draft" : "none";
    }
    const state = replyStateOf(replyEvents);
    const outgoing = Array.isArray(meta.outbound) ? meta.outbound.map(toOutgoing) : [];
    const leadName = lead ? lead.name : null;
    const item = {
      id: row.id,
      messageId: row.messageId,
      recipient: row.recipient,
      leadId: lead ? lead.id : meta.leadId || null,
      leadName,
      company: lead ? lead.companyName : null,
      jobTitle: lead ? lead.jobTitle : null,
      campaignId: meta.campaignId || null,
      campaignName: campaignById.get(meta.campaignId) || row.subject || null,
      step: Number.isInteger(meta.step) ? meta.step + 1 : null,
      subject: meta.emailSubject || row.subject || "(no subject)",
      hasBody: Boolean(body),
      bodySource,
      body: full ? body : undefined,
      bodyPreview: preview(body),
      sentAt: row.createdAt,
      status,
      opened: related.some((e) => e.type === "OPENED"),
      clicked: related.some((e) => e.type === "CLICKED"),
      replyCount: replies.length,
      lastReplyAt: replies.length ? replies[replies.length - 1].repliedAt : null,
      replies,
      // Inbox page fields
      intent: state.intent,
      label: state.label,
      unread: state.unread,
      lastReplyPreview: preview(state.text),
    };
    if (full) {
      item.outgoing = outgoing;
      item.lead = lead
        ? {
            id: lead.id,
            name: lead.name,
            email: lead.email,
            phone: lead.phone || null,
            company: lead.companyName || null,
            jobTitle: lead.jobTitle || null,
            location: lead.location || null,
            industry: lead.industry || null,
            companySize: lead.companySize || null,
            status: lead.status || null,
            score: typeof lead.score === "number" ? lead.score : null,
          }
        : null;
      item.analysis = state.analysis;
      item.suggestedReply =
        (state.analysis && typeof state.analysis.suggestedReply === "string" && state.analysis.suggestedReply.trim()) ||
        fallbackSuggestedReply({ intent: state.intent || "OTHER", leadName });
    }
    return item;
  });
};

// Applies a change to the metadata of every REPLIED row of one conversation (or of all of them).
const patchReplyMeta = async (orgId, messageId, patcher, onlyIf = null) => {
  const where = { orgId, type: "REPLIED", ...(messageId ? { messageId } : { messageId: { not: null } }) };
  const events = await prisma.emailEvent.findMany({ where, select: { id: true, metadata: true }, take: 5000 });
  const targets = events.filter((ev) => !onlyIf || onlyIf(asMeta(ev.metadata)));
  for (let i = 0; i < targets.length; i += 20) {
    await Promise.all(
      targets.slice(i, i + 20).map((ev) =>
        prisma.emailEvent.update({ where: { id: ev.id }, data: { metadata: patcher({ ...asMeta(ev.metadata) }) } })
      )
    );
  }
  return targets.length;
};

// Runs the reply analysis once for the newest reply that has text but no analysis yet.
const ensureReplyAnalysis = async (orgId, row) => {
  try {
    const events = await prisma.emailEvent.findMany({
      where: { orgId, type: "REPLIED", messageId: row.messageId },
      orderBy: { createdAt: "asc" },
      select: { id: true, metadata: true },
    });
    const last = events[events.length - 1];
    if (!last) return;
    const meta = asMeta(last.metadata);
    const text = replyTextOf(meta);
    if (!text || meta.replyIntelligence || meta.analysisTried) return;

    const rowMeta = asMeta(row.metadata);
    const lead = rowMeta.leadId
      ? await prisma.lead.findFirst({
          where: { id: Number(rowMeta.leadId), orgId },
          select: { name: true, companyName: true, jobTitle: true },
        })
      : null;

    let analysis = null;
    try {
      const { analyzeEmailReply } = require("../services/aiEmailService");
      analysis = await analyzeEmailReply({
        replyBody: text,
        leadName: lead?.name || "",
        company: lead?.companyName || "",
        jobTitle: lead?.jobTitle || "",
      });
    } catch (err) {
      logger.warn("inbox.analysis_failed", { error: err.message });
    }
    await prisma.emailEvent.update({
      where: { id: last.id },
      data: { metadata: { ...meta, ...(analysis ? { replyIntelligence: analysis } : {}), analysisTried: true } },
    });
  } catch (err) {
    logger.warn("inbox.analysis_failed", { error: err.message });
  }
};

const findSentRow = (orgId, id) => prisma.emailEvent.findFirst({ where: { ...campaignSentWhere(orgId, null), id } });
const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// GET /api/inbox?status=all|replied|waiting|bounced&tab=all|unread|interested|meeting&campaignId=&q=&page=&limit=
const list = asyncHandler(async (req, res) => {
  const orgId = req.orgId;
  const page = clamp(parseInt(req.query.page, 10) || 1, 1, 10000);
  const limit = clamp(parseInt(req.query.limit, 10) || 25, 1, 100);
  const status = STATUSES.includes(req.query.status) ? req.query.status : "all";
  const tab = TABS.includes(req.query.tab) ? req.query.tab : "all";
  const campaignId = Number(req.query.campaignId) > 0 ? Number(req.query.campaignId) : null;
  const q = String(req.query.q || "").trim().slice(0, 100);

  const [index, bouncedAll] = await Promise.all([repliedIndex(orgId), messageIdsOf(orgId, "BOUNCED")]);
  const repliedIds = [...index.keys()];
  const repliedSet = new Set(repliedIds);
  const bouncedIds = bouncedAll.filter((id) => !repliedSet.has(id));

  const base = campaignSentWhere(orgId, campaignId);
  const where = { ...base, AND: [...base.AND] };
  if (status === "replied") where.AND.push({ messageId: { in: repliedIds } });
  if (status === "bounced") where.AND.push({ messageId: { in: bouncedIds } });
  if (status === "waiting") where.AND.push({ messageId: { notIn: [...repliedIds, ...bouncedIds] } });

  if (tab !== "all") {
    const keep = {
      unread: (s) => s.unread,
      interested: (s) => s.intent === "INTERESTED",
      meeting: (s) => s.intent === "MEETING_REQUEST",
    }[tab];
    where.AND.push({ messageId: { in: repliedIds.filter((id) => keep(index.get(id))) } });
  }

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

  const [rows, total, sentTotal, bouncedTotal, repliedRows] = await Promise.all([
    prisma.emailEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
    prisma.emailEvent.count({ where }),
    prisma.emailEvent.count({ where: base }),
    prisma.emailEvent.count({ where: { ...base, AND: [...base.AND, { messageId: { in: bouncedIds } }] } }),
    prisma.emailEvent.findMany({
      where: { ...base, AND: [...base.AND, { messageId: { in: repliedIds } }] },
      select: { messageId: true },
    }),
  ]);

  // Reply numbers (only replies to campaign emails of this organization).
  let unread = 0;
  let interested = 0;
  let meetingRequests = 0;
  for (const r of repliedRows) {
    const s = index.get(r.messageId);
    if (!s) continue;
    if (s.unread) unread += 1;
    if (s.intent === "INTERESTED") interested += 1;
    if (s.intent === "MEETING_REQUEST") meetingRequests += 1;
  }
  const repliedTotal = repliedRows.length;

  const items = await buildItems(orgId, rows);
  const cfg = getConfig();
  // Optional extras for the page header (14-day trend, median reply time). Never blocks the list.
  let insights = { trend: [], medianReplyHours: null };
  try {
    insights = await inboxQuery.insights(prisma, orgId, { campaignId });
  } catch (err) {
    logger.warn("inbox.insights_failed", { error: err.message });
  }
  return response.success(res, {
    items,
    ...insights,
    pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), hasMore: page * limit < total },
    summary: {
      sent: sentTotal,
      replied: repliedTotal,
      bounced: bouncedTotal,
      waiting: Math.max(0, sentTotal - repliedTotal - bouncedTotal),
      replyRate: sentTotal ? Math.round((repliedTotal / sentTotal) * 1000) / 10 : 0,
      unread,
      interested,
      meetingRequests,
    },
    replyDetection: getStatus(cfg),
  });
});

// GET /api/inbox/:id  (one sent email with its full body, replies, lead details and AI analysis)
const get = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return response.error(res, "Invalid email id", 400);
  const row = await findSentRow(req.orgId, id);
  if (!row) return response.error(res, "Email not found", 404);
  await ensureReplyAnalysis(req.orgId, row);
  const [item] = await buildItems(req.orgId, [row], { full: true });
  return response.success(res, item);
});

// POST /api/inbox/:id/read  { read: true|false }  (opening a conversation marks it read)
const markRead = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return response.error(res, "Invalid email id", 400);
  const row = await findSentRow(req.orgId, id);
  if (!row) return response.error(res, "Email not found", 404);
  const read = req.body?.read !== false;
  const now = new Date().toISOString();
  const updated = await patchReplyMeta(req.orgId, row.messageId, (m) => {
    if (read) m.readAt = m.readAt || now;
    else delete m.readAt;
    return m;
  });
  return response.success(res, { id, read, updated });
});

// POST /api/inbox/read-all
const markAllRead = asyncHandler(async (req, res) => {
  const now = new Date().toISOString();
  const updated = await patchReplyMeta(req.orgId, null, (m) => ({ ...m, readAt: now }), (m) => !m.readAt);
  return response.success(res, { updated });
});

// PATCH /api/inbox/:id/label  { label: "INTERESTED" | ... | null }  (null goes back to automatic)
const setLabel = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return response.error(res, "Invalid email id", 400);
  const raw = req.body?.label;
  const label = raw === null || raw === undefined || raw === "" ? null : String(raw).toUpperCase();
  if (label !== null && !INTENTS.includes(label)) return response.error(res, "Unknown label", 400);
  const row = await findSentRow(req.orgId, id);
  if (!row) return response.error(res, "Email not found", 404);
  const updated = await patchReplyMeta(req.orgId, row.messageId, (m) => {
    m.label = label;
    return m;
  });
  if (!updated) return response.error(res, "This email has no reply yet.", 409);
  return response.success(res, { id, label });
});

// POST /api/inbox/:id/reply  { body, subject? }  (send an answer to the person who replied)
const reply = asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return response.error(res, "Invalid email id", 400);
  const text = String(req.body?.body ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return response.error(res, "Write a message first.", 400);
  if (text.length > MAX_REPLY_CHARS) return response.error(res, `Reply is too long (max ${MAX_REPLY_CHARS} characters).`, 400);

  const row = await findSentRow(req.orgId, id);
  if (!row) return response.error(res, "Email not found", 404);

  const replyEvents = await prisma.emailEvent.findMany({
    where: { orgId: req.orgId, type: "REPLIED", messageId: row.messageId },
    orderBy: { createdAt: "asc" },
    select: { id: true, recipient: true, subject: true, metadata: true },
  });
  const lastReply = replyEvents[replyEvents.length - 1];
  if (!lastReply) return response.error(res, "There is no reply to answer yet.", 409);
  const lastMeta = asMeta(lastReply.metadata);

  const to = String(lastMeta.from || row.recipient || "").trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return response.error(res, "Recipient email is not valid.", 400);

  const { isSuppressed } = require("../services/suppressionService");
  if (await isSuppressed(req.orgId, to)) {
    return response.error(res, "This address is on the suppression list, so no email can be sent.", 409);
  }
  const rowMeta = asMeta(row.metadata);
  if (rowMeta.leadId) {
    const lead = await prisma.lead.findFirst({
      where: { id: Number(rowMeta.leadId), orgId: req.orgId },
      select: { doNotContact: true },
    });
    if (lead?.doNotContact) return response.error(res, "This lead is marked Do Not Contact.", 409);
  }

  const baseSubject = String(req.body?.subject || lastMeta.replySubject || rowMeta.emailSubject || row.subject || "").trim().slice(0, 200);
  const subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject || "your email"}`;

  const { sendReply } = require("../services/emailService");
  const result = await sendReply({ to, subject, text, inReplyTo: lastMeta.imapMessageId || undefined });
  if (!result.ok) return response.error(res, result.error || "Could not send the reply.", 502);

  // Keep the answer on the original email (see the note at the top of this file).
  const freshRow = (await findSentRow(req.orgId, id)) || row;
  const freshMeta = asMeta(freshRow.metadata);
  const outbound = [
    ...(Array.isArray(freshMeta.outbound) ? freshMeta.outbound : []),
    {
      id: `out-${Date.now()}`,
      to,
      subject,
      text: text.slice(0, 8000),
      sentAt: new Date().toISOString(),
      messageId: result.messageId || null,
      sentBy: req.user?.id ?? null,
      sentByName: req.user?.name || null,
    },
  ].slice(-MAX_OUTBOUND_KEPT);
  await prisma.emailEvent.update({ where: { id: row.id }, data: { metadata: { ...freshMeta, outbound } } });
  const now = new Date().toISOString();
  await patchReplyMeta(req.orgId, row.messageId, (m) => ({ ...m, readAt: m.readAt || now }));

  await require("../services/activityNotifications").activity("INBOX_REPLY_SENT", {
    orgId: req.orgId, userId: req.user?.id, conversationId: row.id,
    key: result.messageId || outbound[outbound.length - 1].id,
  }, prisma);
  const updatedRow = (await findSentRow(req.orgId, id)) || row;
  const [item] = await buildItems(req.orgId, [updatedRow], { full: true });
  return response.success(res, item);
});

// GET /api/inbox/status?verify=true  (mailbox connection status & optional live IMAP check)
const status = asyncHandler(async (req, res) => {
  const config = getConfig();
  const shouldVerify =
    String(req.query.verify || "").toLowerCase() === "true" || req.query.verify === "1";
  const base = getStatus(config, { includeUser: shouldVerify });
  if (!shouldVerify) return response.success(res, base);
  const live = await verifyConnection({ config, cooldownMs: SYNC_COOLDOWN_MS });
  return response.success(res, { ...base, ...live });
});

// POST /api/inbox/sync  (check the mailbox for new replies right now)
const sync = asyncHandler(async (req, res) => {
  const config = getConfig();
  const result = await syncNow({ prisma, config, cooldownMs: SYNC_COOLDOWN_MS });
  if (!result.ok) {
    if (result.code === 502) logger.warn("inbox.sync_failed", { error: result.error });
    return response.error(res, result.error, result.code || 502);
  }
  const { ok, ...payload } = result;
  return response.success(res, payload);
});

module.exports = {
  list,
  get,
  status,
  sync,
  markRead,
  markAllRead,
  setLabel,
  reply,
  buildItems,
  campaignSentWhere,
  replyStateOf,
};
