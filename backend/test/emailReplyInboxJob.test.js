const test = require("node:test");
const assert = require("node:assert/strict");

const fakeRedis = {
  isOpen: true,
  values: new Map(),
  get: async function (key) {
    return this.values.get(key) || null;
  },
  set: async function (key, value) {
    this.values.set(key, value);
    return "OK";
  },
};

const redisModulePath = require.resolve("../config/redis");
const postgresModulePath = require.resolve("../config/postgres");
const originalRedis = require.cache[redisModulePath];
const originalPostgres = require.cache[postgresModulePath];
require.cache[redisModulePath] = {
  id: redisModulePath,
  filename: redisModulePath,
  loaded: true,
  exports: { redisClient: fakeRedis },
};
require.cache[postgresModulePath] = {
  id: postgresModulePath,
  filename: postgresModulePath,
  loaded: true,
  exports: { prisma: {} },
};

const { getCursorKey, getImapConfig, pollInbox, readHeader } = require("../jobs/emailReplyInboxJob");

test.after(() => {
  for (const [modulePath, original] of [
    [redisModulePath, originalRedis],
    [postgresModulePath, originalPostgres],
  ]) {
    if (original) require.cache[modulePath] = original;
    else delete require.cache[modulePath];
  }
});

const makeClient = ({ uidNext, uidValidity = 12n, messages, uids }) => {
  const calls = { searches: [], fetched: [] };
  return {
    calls,
    options: { auth: { user: "sender@example.com" } },
    mailbox: { uidNext, uidValidity },
    getMailboxLock: async () => ({ release() {} }),
    search: async (query, options) => {
      calls.searches.push({ query, options });
      return uids;
    },
    fetchOne: async (uid, query, options) => {
      calls.fetched.push({ uid, query, options });
      return messages[uid] || false;
    },
  };
};

const makeMessage = ({ from, messageId, inReplyTo, references = "" }) => ({
  envelope: {
    from: from ? [{ address: from }] : [],
    messageId,
    inReplyTo,
    subject: "Re: Campaign",
  },
  source: Buffer.from(`References: ${references}\r\n\r\n`, "utf8"),
});

test("polls only new UIDs and records replies using headers without reading message bodies", async () => {
  fakeRedis.values.clear();
  const client = makeClient({
    uidNext: 40,
    uids: [40, 41],
    messages: {
      40: makeMessage({
        from: "lead@example.com",
        messageId: "<reply-40@example.com>",
        inReplyTo: "<sent-1@example.com>",
      }),
      41: makeMessage({
        from: "newsletter@example.com",
        messageId: "<newsletter@example.com>",
      }),
    },
  });
  const recorded = [];

  const count = await pollInbox({
    client,
    redis: fakeRedis,
    storeReply: async (payload) => {
      recorded.push(payload);
      return { duplicate: false };
    },
    log: { info() {} },
  });

  assert.equal(count, 1);
  assert.deepEqual(client.calls.searches[0].query, { uid: "40:*" });
  assert.deepEqual(recorded, [{
    from: "lead@example.com",
    replyMessageId: "<reply-40@example.com>",
    inReplyTo: "<sent-1@example.com>",
    references: undefined,
    subject: "Re: Campaign",
    source: "imap",
  }]);
  assert.equal(client.calls.fetched[0].query.source.maxLength, 64 * 1024);
  const cursor = JSON.parse(fakeRedis.values.get(getCursorKey("sender@example.com")));
  assert.deepEqual(cursor, { uidValidity: "12", lastUid: 41 });
});

test("uses References when In-Reply-To is absent", async () => {
  fakeRedis.values.clear();
  const key = getCursorKey("sender@example.com");
  fakeRedis.values.set(key, JSON.stringify({ uidValidity: "12", lastUid: 49 }));
  const client = makeClient({
    uidNext: 51,
    uids: [50],
    messages: {
      50: makeMessage({
        from: "lead@example.com",
        messageId: "<reply-50@example.com>",
        references: "<older@example.com>\r\n <sent-2@example.com>",
      }),
    },
  });
  let recorded;

  await pollInbox({
    client,
    redis: fakeRedis,
    storeReply: async (payload) => {
      recorded = payload;
      return { duplicate: false };
    },
    log: { info() {} },
  });

  assert.deepEqual(client.calls.searches[0].query, { uid: "50:*" });
  assert.equal(recorded.inReplyTo, undefined);
  assert.equal(recorded.references, "<older@example.com> <sent-2@example.com>");
});

test("does not advance the cursor past a message when storing its reply fails", async () => {
  fakeRedis.values.clear();
  const client = makeClient({
    uidNext: 8,
    uids: [8],
    messages: {
      8: makeMessage({
        from: "lead@example.com",
        messageId: "<reply-8@example.com>",
        inReplyTo: "<sent-8@example.com>",
      }),
    },
  });

  await assert.rejects(
    pollInbox({
      client,
      redis: fakeRedis,
      storeReply: async () => {
        throw new Error("database unavailable");
      },
      log: { info() {} },
    }),
    /database unavailable/
  );

  const cursor = JSON.parse(fakeRedis.values.get(getCursorKey("sender@example.com")));
  assert.deepEqual(cursor, { uidValidity: "12", lastUid: 7 });
});

test("parses folded References headers", () => {
  assert.equal(
    readHeader(Buffer.from("References: <first@example.com>\r\n <second@example.com>\r\n\r\nBody"), "References"),
    "<first@example.com> <second@example.com>"
  );
});

test("removes Google App Password display spaces from the IMAP login value", () => {
  const saved = {
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    EMAIL_USER: process.env.EMAIL_USER,
    EMAIL_PASS: process.env.EMAIL_PASS,
  };
  process.env.SMTP_USER = "sender@example.com";
  process.env.SMTP_PASS = "abcd efgh ijkl mnop";
  delete process.env.EMAIL_USER;
  delete process.env.EMAIL_PASS;

  try {
    assert.equal(getImapConfig().pass, "abcdefghijklmnop");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
