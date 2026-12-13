// Reply detection: reads the sending mailbox over IMAP and records a REPLIED email event
// when a campaign recipient answers. Uses IMAP_* env vars, falling back to SMTP_USER / SMTP_PASS
// (for Gmail use an App Password). Disabled when no credentials or REPLY_DETECTION=off.
const logger = require("../utils/logger");

const AUTO_SUBJECT = /^(?:\s*(?:automatic reply|auto(?:matic)?[- ]?reply|out of office|undeliverable|delivery status notification|mail delivery (?:failed|subsystem)|returned mail)\b)/i;
const AUTO_FROM = /(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i;

const extractAddress = (value) => {
  if (!value) return "";
  const v = typeof value === "string" ? value : value.address || "";
  const m = String(v).match(/<([^>]+)>/);
  return (m ? m[1] : String(v)).trim().toLowerCase();
};

// A real reply either references an earlier message or has a "Re:" subject.
// (Without this, a campaign sent to your own mailbox would count as its own reply.)
const looksLikeReply = ({ inReplyTo, subject }) =>
  Boolean(inReplyTo) || /^\s*(re|aw|sv)\s*:/i.test(subject || "");

const isAutoReply = ({ from, subject, headersText = "" }) => {
  if (AUTO_FROM.test(from || "")) return true;
  if (AUTO_SUBJECT.test(subject || "")) return true;
  const h = String(headersText).toLowerCase();
  if (/^auto-submitted:\s*(?!no\b)\S+/m.test(h)) return true;
  if (/^precedence:\s*(bulk|auto_reply|junk)/m.test(h)) return true;
  if (/^x-failed-recipients:/m.test(h)) return true;
  return false;
};

// ---- Reply text (shown in the Inbox page) ----
const MAX_REPLY_CHARS = 4000;

// Keeps what the person wrote and drops the quoted history under it.
const cleanReplyText = (raw) => {
  const lines = String(raw || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1] || "";
    if (/^\s*On\s.+/i.test(line) && (/wrote:\s*$/i.test(line) || /wrote:\s*$/i.test(next))) break;
    if (/^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}\s*$/i.test(line)) break;
    if (/^\s*_{5,}\s*$/.test(line) && /^\s*from:/i.test(next)) break;
    if (/^\s*from:\s.+/i.test(line) && /^\s*(sent|date):/i.test(next)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_REPLY_CHARS);
};

const htmlToText = (html) =>
  String(html || "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");

// First text part of the given type that is not an attachment.
const findTextPart = (node, wantType) => {
  if (!node) return null;
  if (Array.isArray(node.childNodes) && node.childNodes.length) {
    for (const child of node.childNodes) {
      const found = findTextPart(child, wantType);
      if (found) return found;
    }
    return null;
  }
  const type = String(node.type || "").toLowerCase();
  const disposition = String(node.disposition || "").toLowerCase();
  return type === wantType && disposition !== "attachment" ? node : null;
};

const readPart = async (client, uid, node) => {
  const { content } = await client.download(uid, node.part || "1", { uid: true, maxBytes: 200000 });
  const chunks = [];
  for await (const chunk of content) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  const charset = String((node.parameters && node.parameters.charset) || "utf-8").toLowerCase();
  if (/^(utf-?8|us-ascii)$/.test(charset)) return buf.toString("utf8");
  try {
    return require("iconv-lite").decode(buf, charset);
  } catch (_) {
    return buf.toString("utf8");
  }
};

// Reads the readable text of one IMAP message. Returns "" when it cannot be read.
const fetchReplyText = async (client, uid, bodyStructure) => {
  try {
    const plain = findTextPart(bodyStructure, "text/plain");
    if (plain) return cleanReplyText(await readPart(client, uid, plain));
    const html = findTextPart(bodyStructure, "text/html");
    if (html) return cleanReplyText(htmlToText(await readPart(client, uid, html)));
  } catch (_) {
    /* the reply is still recorded without its text */
  }
  return "";
};

const loadReplyText = async (message) => {
  try {
    if (message.text) return cleanReplyText(message.text);
    if (typeof message.loadText === "function") return cleanReplyText(await message.loadText());
  } catch (_) {
    /* ignore */
  }
  return "";
};

// Records one incoming message. Returns { recorded, reason }.
const recordReply = async ({ prisma, message, ownAddress = "" }) => {
  const from = extractAddress(message.from);
  const subject = message.subject || "";
  const imapMessageId = message.messageId || null;
  const date = message.date ? new Date(message.date) : new Date();

  if (!from) return { recorded: false, reason: "no-from" };
  if (!looksLikeReply({ inReplyTo: message.inReplyTo, subject })) return { recorded: false, reason: "not-a-reply" };
  if (isAutoReply({ from, subject, headersText: message.headersText })) return { recorded: false, reason: "auto-reply" };
  if (!imapMessageId) return { recorded: false, reason: "no-message-id" };

  const sent = await prisma.emailEvent.findFirst({
    where: {
      type: "SENT",
      recipient: { equals: from, mode: "insensitive" },
      createdAt: { lte: new Date(date.getTime() + 5 * 60 * 1000) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!sent) return { recorded: false, reason: "no-matching-sent-email" };

  const dup = await prisma.emailEvent.findFirst({
    where: { type: "REPLIED", metadata: { path: ["imapMessageId"], equals: imapMessageId } },
    select: { id: true, metadata: true },
  });
  if (dup) {
    // A reply saved before reply text was stored: fill the text in once.
    const dupMeta = dup.metadata || {};
    if (!dupMeta.replyTextChecked && (message.text || typeof message.loadText === "function")) {
      const replyText = await loadReplyText(message);
      await prisma.emailEvent
        .update({ where: { id: dup.id }, data: { metadata: { ...dupMeta, replyText, replyTextChecked: true } } })
        .catch(() => {});
    }
    return { recorded: false, reason: "duplicate" };
  }

  const replyText = await loadReplyText(message);
  const meta = sent.metadata || {};
  await prisma.emailEvent.create({
    data: {
      orgId: sent.orgId ?? null,
      type: "REPLIED",
      recipient: from,
      subject: subject || sent.subject || null,
      messageId: sent.messageId,
      metadata: {
        source: "imap",
        imapMessageId,
        sequenceId: meta.sequenceId ?? null,
        campaignId: meta.campaignId ?? null,
        enrollmentId: meta.enrollmentId ?? null,
        leadId: meta.leadId ?? null,
        repliedAt: date.toISOString(),
        from,
        replySubject: subject || null,
        replyText,
        replyTextChecked: true,
      },
    },
  });

  if (meta.enrollmentId) {
    await prisma.sequenceEnrollment
      .updateMany({ where: { id: meta.enrollmentId, status: "ACTIVE" }, data: { status: "REPLIED", nextRunAt: null } })
      .catch(() => {});
  }
  return { recorded: true, reason: "ok" };
};

const getConfig = () => ({
  host: process.env.IMAP_HOST || "imap.gmail.com",
  port: Number(process.env.IMAP_PORT || 993),
  user: process.env.IMAP_USER || process.env.SMTP_USER || process.env.EMAIL_USER || "",
  pass: process.env.IMAP_PASS || process.env.SMTP_PASS || process.env.EMAIL_PASS || "",
  sinceDays: Math.max(1, Number(process.env.REPLY_SINCE_DAYS || 7)),
  intervalSec: Math.max(15, Number(process.env.REPLY_POLL_SECONDS || 60)),
  disabled: String(process.env.REPLY_DETECTION || "").toLowerCase() === "off",
});

// One IMAP pass. `ImapFlow` is injectable for tests.
const pollOnce = async ({ prisma, ImapFlow, config = getConfig() }) => {
  const Client = ImapFlow || require("imapflow").ImapFlow;
  const client = new Client({
    host: config.host,
    port: config.port,
    secure: config.port === 993,
    auth: { user: config.user, pass: config.pass },
    logger: false,
  });
  const stats = { scanned: 0, recorded: 0 };
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const since = new Date(Date.now() - config.sinceDays * 24 * 60 * 60 * 1000);
      const uids = (await client.search({ since })) || [];
      for (const uid of uids.slice(-500)) {
        const msg = await client.fetchOne(uid, { envelope: true, bodyStructure: true, headers: ["auto-submitted", "precedence", "x-failed-recipients"] }, { uid: true });
        if (!msg || !msg.envelope) continue;
        stats.scanned += 1;
        const res = await recordReply({
          prisma,
          ownAddress: config.user,
          message: {
            from: msg.envelope.from && msg.envelope.from[0],
            subject: msg.envelope.subject,
            messageId: msg.envelope.messageId,
            inReplyTo: msg.envelope.inReplyTo,
            date: msg.envelope.date,
            headersText: msg.headers ? msg.headers.toString() : "",
            loadText: () => fetchReplyText(client, uid, msg.bodyStructure),
          },
        });
        if (res.recorded) stats.recorded += 1;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return stats;
};

let timer = null;
let busy = false;

const start = ({ prisma }) => {
  const config = getConfig();
  if (config.disabled) return logger.info("reply_detection.disabled");
  if (!config.user || !config.pass) return logger.warn("reply_detection.skipped_no_credentials");
  if (timer) return;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const stats = await pollOnce({ prisma, config });
      if (stats.recorded) logger.info("reply_detection.recorded", stats);
    } catch (err) {
      logger.warn("reply_detection.poll_failed", { error: err.message });
    } finally {
      busy = false;
    }
  };
  logger.info("reply_detection.started", { host: config.host, user: config.user, everySeconds: config.intervalSec });
  setTimeout(run, 10_000);
  timer = setInterval(run, config.intervalSec * 1000);
  if (timer.unref) timer.unref();
};

module.exports = { start, pollOnce, recordReply, cleanReplyText, fetchReplyText, isAutoReply, looksLikeReply, extractAddress, getConfig };
