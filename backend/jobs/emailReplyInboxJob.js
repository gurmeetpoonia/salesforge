const crypto = require("crypto");
const { ImapFlow } = require("imapflow");
const { redisClient } = require("../config/redis");
const { recordCampaignReply } = require("../services/emailReplyTrackingService");
const logger = require("../utils/logger");

const CURSOR_TTL_SECONDS = 60 * 60 * 24 * 365;
const MAX_MESSAGES_PER_POLL = 100;
const HEADER_SOURCE_LIMIT = 64 * 1024;
const POLL_INTERVAL_MS = Math.max(
  30_000,
  Math.min(Number(process.env.EMAIL_REPLY_IMAP_POLL_INTERVAL_MS) || 60_000, 15 * 60_000)
);

let timer = null;
let isPolling = false;
let activePoll = Promise.resolve();

const getImapConfig = () => {
  const user = process.env.SMTP_USER || process.env.EMAIL_USER;
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS;
  if (!user || !pass) return null;

  return {
    host: process.env.IMAP_HOST || "imap.gmail.com",
    port: Number(process.env.IMAP_PORT) || 993,
    secure: process.env.IMAP_SECURE !== "false",
    user,
    pass: pass.replace(/\s/g, ""),
  };
};

const readHeader = (source, headerName) => {
  if (!source) return "";
  const headerBlock = source
    .toString("utf8")
    .split(/\r?\n\r?\n/, 1)[0]
    .replace(/\r?\n[ \t]+/g, " ");
  const prefix = `${headerName.toLowerCase()}:`;
  const line = headerBlock
    .split(/\r?\n/)
    .find((header) => header.toLowerCase().startsWith(prefix));
  return line ? line.slice(line.indexOf(":") + 1).trim() : "";
};

const getCursorKey = (user) =>
  `email-reply-imap:cursor:${crypto.createHash("sha256").update(user.toLowerCase()).digest("hex")}`;

const pollInbox = async ({
  client,
  redis = redisClient,
  storeReply = recordCampaignReply,
  log = logger,
}) => {
  if (!redis.isOpen) {
    throw new Error("Redis is unavailable; cannot safely advance the mailbox cursor.");
  }

  const mailboxLock = await client.getMailboxLock("INBOX", { readOnly: true });
  try {
    const mailbox = client.mailbox;
    if (!mailbox || mailbox.uidValidity == null) {
      throw new Error("The inbox did not return a UID validity value.");
    }

    const cursorKey = getCursorKey(client.options.auth.user);
    const uidValidity = String(mailbox.uidValidity);
    const savedState = await redis.get(cursorKey);
    let lastUid;

    if (savedState) {
      const state = JSON.parse(savedState);
      lastUid = state.uidValidity === uidValidity
        ? Number(state.lastUid)
        : Math.max(0, Number(mailbox.uidNext || 1) - 1);
    } else {
      lastUid = Math.max(0, Number(mailbox.uidNext || 1) - 1);
    }

    const saveCursor = async () => {
      await redis.set(
        cursorKey,
        JSON.stringify({ uidValidity, lastUid }),
        { EX: CURSOR_TTL_SECONDS }
      );
    };

    await saveCursor();
    const matches = await client.search(
      { uid: `${lastUid + 1}:*` },
      { uid: true, strict: true }
    );
    if (matches === false || matches === undefined) {
      throw new Error("The IMAP server rejected the inbox UID search.");
    }

    const uids = matches
      .filter((uid) => Number.isInteger(uid) && uid > lastUid)
      .sort((left, right) => left - right)
      .slice(0, MAX_MESSAGES_PER_POLL);

    let recorded = 0;
    for (const uid of uids) {
      const message = await client.fetchOne(
        uid,
        {
          uid: true,
          envelope: true,
          source: { maxLength: HEADER_SOURCE_LIMIT },
        },
        { uid: true }
      );

      if (message && message.envelope) {
        const envelope = message.envelope;
        const from = envelope.from?.find((address) => address.address)?.address;
        const references = readHeader(message.source, "References");
        if (from && envelope.messageId && (envelope.inReplyTo || references)) {
          try {
            const result = await storeReply({
              from,
              replyMessageId: envelope.messageId,
              inReplyTo: envelope.inReplyTo || undefined,
              references: references || undefined,
              subject: envelope.subject || "",
              source: "imap",
            });
            if (!result.duplicate) recorded += 1;
          } catch (error) {
            if (error.statusCode !== 400 && error.statusCode !== 422) {
              throw error;
            }
          }
        }
      }

      lastUid = uid;
      await saveCursor();
    }

    if (recorded > 0) {
      log.info("email_reply.imap_replies_recorded", { count: recorded });
    }
    return recorded;
  } finally {
    mailboxLock.release();
  }
};

const pollOnce = async () => {
  if (isPolling) return;
  const config = getImapConfig();
  if (!config) {
    logger.warn("email_reply.imap_not_configured", {
      required: ["SMTP_USER/EMAIL_USER", "SMTP_PASS/EMAIL_PASS"],
    });
    return;
  }

  isPolling = true;
  let client;
  activePoll = (async () => {
    client = new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.user, pass: config.pass },
      logger: false,
    });
    client.on("error", (error) => {
      logger.warn("email_reply.imap_connection_error", { err: error.message });
    });

    try {
      await client.connect();
      await pollInbox({ client });
    } finally {
      if (client.usable) {
        await client.logout();
      }
    }
  })()
    .catch((error) => {
      logger.warn("email_reply.imap_poll_failed", { err: error.message });
    })
    .finally(() => {
      isPolling = false;
    });

  await activePoll;
};

const start = () => {
  if (process.env.EMAIL_REPLY_IMAP_ENABLED !== "true" || timer) return;
  if (!getImapConfig()) {
    logger.warn("email_reply.imap_not_configured", {
      required: ["SMTP_USER/EMAIL_USER", "SMTP_PASS/EMAIL_PASS"],
    });
    return;
  }
  void pollOnce();
  timer = setInterval(() => {
    void pollOnce();
  }, POLL_INTERVAL_MS);
  timer.unref();
  logger.info("email_reply.imap_polling_started", {
    intervalMs: POLL_INTERVAL_MS,
    host: process.env.IMAP_HOST || "imap.gmail.com",
  });
};

const stop = async () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  await activePoll;
};

module.exports = {
  getCursorKey,
  getImapConfig,
  pollInbox,
  readHeader,
  start,
  stop,
};
