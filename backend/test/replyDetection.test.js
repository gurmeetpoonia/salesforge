const test = require("node:test");
const assert = require("node:assert/strict");
const {
  recordReply,
  isAutoReply,
  looksLikeReply,
  extractAddress,
  normalizeSubject,
  parseMessageIds,
  inferImapHost,
  normalizePassword,
  pollOnce,
  syncNow,
  verifyConnection,
  getStatus,
  resetSyncState,
} = require("../services/replyDetectionService");

const makePrisma = ({ sent = null, sentList = null, dup = null } = {}) => {
  const created = [];
  const updated = [];
  const api = {
    created,
    updated,
    emailEvent: {
      findFirst: async ({ where }) => (where.type === "SENT" ? sent : dup),
      create: async ({ data }) => { created.push(data); return data; },
    },
    sequenceEnrollment: { updateMany: async (a) => { updated.push(a); return { count: 1 }; } },
  };
  if (Array.isArray(sentList)) {
    api.emailEvent.findMany = async () => sentList;
  }
  return api;
};
const SENT = { orgId: 1, messageId: "m-1", subject: "Hello", metadata: { sequenceId: 4, campaignId: 6, enrollmentId: 9, leadId: 2 } };
const reply = (o = {}) => ({ from: { address: "Lead@Gmail.com" }, subject: "Re: Hello", messageId: "<r1@x>", inReplyTo: "<a@b>", date: new Date(), ...o });

test("helpers", () => {
  assert.equal(extractAddress("Gurmeet <G@Gmail.com>"), "g@gmail.com");
  assert.equal(extractAddress({ address: "A@B.com" }), "a@b.com");
  assert.equal(looksLikeReply({ subject: "Hello" }), false);
  assert.equal(looksLikeReply({ subject: "RE: Hello" }), true);
  assert.equal(looksLikeReply({ inReplyTo: "<x>", subject: "Hello" }), true);
  assert.equal(looksLikeReply({ references: ["<x>"], subject: "Hello" }), true);
  assert.equal(isAutoReply({ from: "mailer-daemon@googlemail.com", subject: "x" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Automatic reply: away" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x", headersText: "Auto-Submitted: auto-replied\r\n" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x", headersText: "Auto-Submitted: no\r\n" }), false);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x" }), false);
  assert.equal(normalizeSubject("Re: Fwd:  Quick   Hello "), "quick hello");
  assert.deepEqual(parseMessageIds("<a@x> <b@y>", ["<B@Y>"]), ["<a@x>", "<b@y>"]);
  assert.equal(inferImapHost("smtp.gmail.com"), "imap.gmail.com");
  assert.equal(inferImapHost("smtp.office365.com"), "outlook.office365.com");
  assert.equal(inferImapHost("smtp.zoho.in"), "imap.zoho.in");
  assert.equal(inferImapHost("smtp.customhost.io"), "imap.customhost.io");
  assert.equal(normalizePassword("abcd efgh ijkl mnop", "imap.gmail.com"), "abcdefghijklmnop");
  assert.equal(normalizePassword("my pass with spaces", "imap.custom.com"), "my pass with spaces");
});

test("a real reply creates a REPLIED event with the campaign's messageId and stops the enrollment", async () => {
  const prisma = makePrisma({ sent: SENT });
  const r = await recordReply({ prisma, message: reply() });
  assert.equal(r.recorded, true);
  assert.equal(prisma.created.length, 1);
  assert.equal(prisma.created[0].type, "REPLIED");
  assert.equal(prisma.created[0].messageId, "m-1");
  assert.equal(prisma.created[0].orgId, 1);
  assert.equal(prisma.created[0].recipient, "lead@gmail.com");
  assert.equal(prisma.created[0].metadata.imapMessageId, "<r1@x>");
  assert.equal(prisma.updated[0].where.id, 9);
  assert.equal(prisma.updated[0].data.status, "REPLIED");
});

test("matches the exact campaign thread via In-Reply-To / References and ignores outbound echoes", async () => {
  const sentList = [
    {
      orgId: 1,
      messageId: "m-new",
      subject: "Campaign B",
      metadata: { campaignId: 20, emailSubject: "Second offer", smtpMessageId: "<smtp-b@mail>" },
    },
    {
      orgId: 1,
      messageId: "m-old",
      subject: "Campaign A",
      metadata: {
        campaignId: 10,
        enrollmentId: 55,
        emailSubject: "First offer",
        smtpMessageId: "<smtp-a@mail>",
        outbound: [{ messageId: "<our-reply@mail>" }],
      },
    },
  ];

  // Reply references Campaign A via References header -> attaches to m-old, not m-new
  const p1 = makePrisma({ sentList });
  const r1 = await recordReply({
    prisma: p1,
    message: reply({
      subject: "Re: First offer",
      inReplyTo: null,
      headersText: "References: <smtp-a@mail>\r\n",
      messageId: "<lead-reply@mail>",
    }),
  });
  assert.equal(r1.recorded, true);
  assert.equal(p1.created[0].messageId, "m-old");
  assert.equal(p1.created[0].metadata.campaignId, 10);

  // Echo of our own outbound reply -> ignored
  const p2 = makePrisma({ sentList });
  const r2 = await recordReply({
    prisma: p2,
    message: reply({ messageId: "<our-reply@mail>", inReplyTo: "<lead-reply@mail>" }),
  });
  assert.equal(r2.recorded, false);
  assert.equal(r2.reason, "outbound-echo");
  assert.equal(p2.created.length, 0);
});

test("skips: original mail (no Re:), auto replies, unknown sender, duplicates", async () => {
  const p1 = makePrisma({ sent: SENT });
  assert.equal((await recordReply({ prisma: p1, message: reply({ subject: "Hello", inReplyTo: null }) })).reason, "not-a-reply");
  assert.equal((await recordReply({ prisma: p1, message: reply({ subject: "Automatic reply: Hello" }) })).reason, "auto-reply");
  assert.equal((await recordReply({ prisma: makePrisma({ sent: null }), message: reply() })).reason, "no-matching-sent-email");
  assert.equal((await recordReply({ prisma: makePrisma({ sent: SENT, dup: { id: 1 } }), message: reply() })).reason, "duplicate");
  assert.equal(p1.created.length, 0);
});

test("pollOnce reads INBOX over IMAP using UIDs and records replies", async () => {
  const prisma = makePrisma({ sent: SENT });
  const calls = [];
  const searchOpts = [];
  const fetchOpts = [];
  class FakeImap {
    async connect() { calls.push("connect"); }
    async getMailboxLock(box) { calls.push(box); return { release: () => calls.push("release") }; }
    async search(query, opts) { searchOpts.push({ query, opts }); return [101, 202]; }
    async fetchOne(uid, query, opts) {
      fetchOpts.push({ uid, query, opts });
      return uid === 101
        ? { envelope: { from: [{ address: "lead@gmail.com" }], subject: "Hello", messageId: "<o@x>", date: new Date() } }
        : { envelope: { from: [{ address: "lead@gmail.com" }], subject: "Re: Hello", messageId: "<r2@x>", inReplyTo: "<o@x>", date: new Date() } };
    }
    async logout() { calls.push("logout"); }
  }
  const stats = await pollOnce({ prisma, ImapFlow: FakeImap, config: { host: "h", port: 993, user: "u", pass: "p", sinceDays: 7 } });
  assert.deepEqual(stats, { scanned: 2, recorded: 1 });
  assert.deepEqual(calls, ["connect", "INBOX", "release", "logout"]);
  // Critical: search MUST request UIDs so fetchOne(..., { uid: true }) targets the real message
  assert.deepEqual(searchOpts[0].opts, { uid: true });
  assert.deepEqual(fetchOpts.map((f) => [f.uid, f.opts]), [
    [101, { uid: true }],
    [202, { uid: true }],
  ]);
  assert.ok(fetchOpts[0].query.headers.includes("references"));
});

test("pollOnce skips a single broken message without aborting remaining replies", async () => {
  const prisma = makePrisma({ sent: SENT });
  class FlakyImap {
    async connect() {}
    async getMailboxLock() { return { release() {} }; }
    async search() { return [10, 11]; }
    async fetchOne(uid) {
      if (uid === 10) throw new Error("corrupt MIME");
      return { envelope: { from: [{ address: "lead@gmail.com" }], subject: "Re: Hello", messageId: "<ok@x>", inReplyTo: "<o@x>", date: new Date() } };
    }
    async logout() {}
  }
  const stats = await pollOnce({ prisma, ImapFlow: FlakyImap, config: { host: "h", port: 993, user: "u", pass: "p", sinceDays: 7 } });
  assert.deepEqual(stats, { scanned: 1, recorded: 1 });
});

test("syncNow enforces credentials, shared lock, cooldown, and surfaces IMAP errors", async () => {
  resetSyncState();
  const missing = await syncNow({ prisma: makePrisma(), config: { host: "h", port: 993, user: "", pass: "", disabled: false } });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 409);

  const off = await syncNow({ prisma: makePrisma(), config: { host: "h", port: 993, user: "u", pass: "p", disabled: true } });
  assert.equal(off.ok, false);
  assert.equal(off.code, 409);

  let releaseConnect;
  class SlowImap {
    async connect() { await new Promise((r) => { releaseConnect = r; }); }
    async getMailboxLock() { return { release() {} }; }
    async search() { return []; }
    async logout() {}
  }
  const cfg = { host: "imap.gmail.com", port: 993, user: "u@gmail.com", pass: "secret", sinceDays: 7, disabled: false };
  const pFirst = syncNow({ prisma: makePrisma(), ImapFlow: SlowImap, config: cfg, cooldownMs: 10000 });
  const concurrent = await syncNow({ prisma: makePrisma(), ImapFlow: SlowImap, config: cfg, cooldownMs: 10000 });
  assert.equal(concurrent.ok, true);
  assert.equal(concurrent.alreadyRunning, true);
  releaseConnect();
  const first = await pFirst;
  assert.equal(first.ok, true);
  assert.equal(first.alreadyRunning, false);

  const soon = await syncNow({ prisma: makePrisma(), ImapFlow: SlowImap, config: cfg, cooldownMs: 10000 });
  assert.equal(soon.ok, true);
  assert.equal(soon.tooSoon, true);

  const st = getStatus(cfg);
  assert.equal(st.enabled, true);
  assert.equal("user" in st, false);
  assert.equal(getStatus(cfg, { includeUser: true }).user, "u@gmail.com");
  assert.ok(st.lastSuccessAt);
  assert.equal(st.lastError, null);

  resetSyncState();
  class FailingImap {
    async connect() { throw new Error("AUTHENTICATIONFAILED"); }
    async logout() {}
  }
  const fail = await syncNow({ prisma: makePrisma(), ImapFlow: FailingImap, config: cfg, cooldownMs: 10000 });
  assert.equal(fail.ok, false);
  assert.equal(fail.code, 502);
  assert.match(fail.error, /AUTHENTICATIONFAILED/);
  assert.equal(getStatus(cfg).lastError, "AUTHENTICATIONFAILED");
  assert.equal(getStatus(cfg).lastSuccessAt, null);
  assert.ok(getStatus(cfg).lastSyncAt);

  // Cooldown also applies after a failed sync so repeated clicks do not hammer IMAP
  const retryAfterFail = await syncNow({ prisma: makePrisma(), ImapFlow: FailingImap, config: cfg, cooldownMs: 10000 });
  assert.equal(retryAfterFail.ok, true);
  assert.equal(retryAfterFail.tooSoon, true);
});

test("verifyConnection tests live IMAP login, INBOX access, and honors cooldown", async () => {
  resetSyncState();
  let goodConnects = 0;
  class GoodImap {
    constructor() { this.mailbox = { exists: 42 }; }
    async connect() { goodConnects += 1; }
    async getMailboxLock() { return { release() {} }; }
    async logout() {}
  }
  const cfg = { host: "imap.gmail.com", port: 993, mailbox: "INBOX", user: "sales@gmail.com", pass: "app-pass", disabled: false };
  const ok = await verifyConnection({ ImapFlow: GoodImap, config: cfg, cooldownMs: 10000 });
  assert.equal(ok.connected, true);
  assert.equal(ok.messages, 42);
  assert.equal(ok.mailbox, "INBOX");
  assert.equal(ok.user, "sales@gmail.com");
  assert.equal(goodConnects, 1);

  const okCached = await verifyConnection({ ImapFlow: GoodImap, config: cfg, cooldownMs: 10000 });
  assert.equal(okCached.connected, true);
  assert.equal(okCached.cached, true);
  assert.equal(okCached.tooSoon, true);
  assert.equal(goodConnects, 1);

  resetSyncState();
  let badConnects = 0;
  class BadImap {
    async connect() { badConnects += 1; throw new Error("Invalid credentials"); }
    async logout() {}
  }
  const bad = await verifyConnection({ ImapFlow: BadImap, config: cfg, cooldownMs: 10000 });
  assert.equal(bad.connected, false);
  assert.match(bad.error, /Invalid credentials/);
  assert.equal(badConnects, 1);

  const badCached = await verifyConnection({ ImapFlow: BadImap, config: cfg, cooldownMs: 10000 });
  assert.equal(badCached.connected, false);
  assert.equal(badCached.cached, true);
  assert.equal(badCached.tooSoon, true);
  assert.equal(badConnects, 1);
});