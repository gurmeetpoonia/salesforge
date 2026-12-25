const test = require("node:test");
const assert = require("node:assert/strict");

// ---- replyIntent: pure rules ----
const { classifyReply, effectiveIntent, fallbackSuggestedReply } = require("../utils/replyIntent");

test("classifyReply labels common replies", () => {
  const cases = [
    ["I'm interested. Please share pricing.", "INTERESTED"],
    ["Can we schedule a meeting?", "MEETING_REQUEST"],
    ["Please contact me next week.", "FOLLOW_UP"],
    ["Not interested. Thanks!", "NOT_INTERESTED"],
    ["Great offer!", "INTERESTED"],
    ["I have a question about pricing.", "QUESTION"],
    ["Please remove me from your list", "OPT_OUT"],
    ["I am out of office until Monday", "OUT_OF_OFFICE"],
    ["Thanks for the information.", "OTHER"],
    ["", "OTHER"],
  ];
  for (const [text, want] of cases) assert.equal(classifyReply(text), want, text);
});

test("effectiveIntent: hand label wins, opt-out wording always wins over AI", () => {
  assert.equal(effectiveIntent({ label: "FOLLOW_UP", analysis: { intent: "INTERESTED" }, text: "I am interested" }), "FOLLOW_UP");
  assert.equal(effectiveIntent({ label: null, analysis: { intent: "INTERESTED" }, text: "Interested but please unsubscribe me" }), "OPT_OUT");
  assert.equal(effectiveIntent({ label: null, analysis: { intent: "MEETING_REQUEST" }, text: "ok" }), "MEETING_REQUEST");
  assert.equal(effectiveIntent({ label: null, analysis: null, text: "I'm interested" }), "INTERESTED");
  assert.equal(effectiveIntent({ label: "BAD", analysis: null, text: "I'm interested" }), "INTERESTED");
});

test("fallbackSuggestedReply greets by first name", () => {
  const r = fallbackSuggestedReply({ intent: "INTERESTED", leadName: "Rahul Kumar" });
  assert.match(r, /^Hi Rahul,/);
  assert.match(fallbackSuggestedReply({ intent: "OTHER", leadName: "" }), /^Hello,/);
});

// ---- controller, with an in-memory fake database ----
const events = [];
let nextId = 100;
const calls = { findManyWhere: [], sent: [] };
const matchesMessage = (ev, w) => {
  // Also honours messageId conditions that are inside AND: [...]
  const conds = [w, ...(Array.isArray(w.AND) ? w.AND : [])].map((c) => c.messageId).filter(Boolean);
  return conds.every((m) => {
    if (typeof m === "string") return ev.messageId === m;
    if (m.in) return m.in.includes(ev.messageId);
    if (m.notIn) return !m.notIn.includes(ev.messageId);
    return true;
  });
};
const notifications = [];
const fakePrisma = {
  user: { findFirst: async () => ({ id: 9 }) },
  notificationPreference: { findFirst: async () => null },
  notification: { create: async ({ data }) => { notifications.push(data); return { id: 1, ...data }; } },
  emailEvent: {
    findMany: async ({ where = {} }) => {
      calls.findManyWhere.push(where);
      return events.filter((e) => (!where.type || e.type === where.type || (where.type.in && where.type.in.includes(e.type))) && e.orgId === where.orgId && matchesMessage(e, where)
        && !(where.metadata && where.metadata.path && where.metadata.path[0] === "parentMessageId" && (e.metadata || {}).parentMessageId !== where.metadata.equals));
    },
    findFirst: async ({ where }) => events.find((e) => e.id === where.id && e.type === "SENT" && e.orgId === where.orgId) || null,
    count: async () => events.filter((e) => e.type === "SENT" && (e.metadata || {}).campaignId).length,
    update: async ({ where, data }) => {
      const ev = events.find((e) => e.id === where.id);
      ev.metadata = data.metadata;
      return ev;
    },
    create: async ({ data }) => {
      const ev = { id: nextId++, createdAt: new Date(), ...data };
      events.push(ev);
      calls.sent.push(ev);
      return ev;
    },
  },
  lead: { findMany: async () => [{ id: 3, name: "Rahul Kumar", email: "rahul@acme.com", companyName: "Acme", jobTitle: "HR" }], findFirst: async () => ({ doNotContact: false, name: "Rahul Kumar" }) },
  workflow: { findMany: async () => [{ id: 7, name: "HP Offers" }] },
  suppression: { findUnique: async () => null },
};
const stub = (rel, exports) => {
  const p = require.resolve(rel);
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
};
stub("../config/postgres", { prisma: fakePrisma });
let mailResult = { ok: true, messageId: "<out-1@mail>" };
let mailArgs = null;
stub("../services/emailService", { sendReply: async (a) => { mailArgs = a; return mailResult; } });
stub("../services/aiEmailService", { analyzeEmailReply: async () => ({ intent: "INTERESTED", summary: "wants pricing", suggestedReply: "Thanks, sending pricing." }) });
const ctrl = require("../controllers/inboxController");

const sent = (id, mid, extra = {}) => ({ id, orgId: 1, type: "SENT", recipient: "rahul@acme.com", subject: "HP offers", messageId: mid, createdAt: new Date("2026-12-10T10:00:00Z"), metadata: { campaignId: 7, leadId: 3, step: 0, emailSubject: "HP offers", emailBody: "Hello Rahul", ...extra } });
const replied = (id, mid, text, extra = {}) => ({ id, orgId: 1, type: "REPLIED", recipient: "rahul@acme.com", subject: "Re: HP offers", messageId: mid, createdAt: new Date("2026-12-10T11:00:00Z"), metadata: { from: "rahul@acme.com", replyText: text, imapMessageId: "<in-" + id + "@mail>", ...extra } });

// asyncHandler does not return its promise, so wait until the response is written.
const run = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      status(c) { this.code = c; return this; },
      json(b) { resolve({ code: this.code || 200, body: b }); return this; },
    };
    handler({ orgId: 1, user: { id: 9, name: "Gurmeet" }, params: {}, query: {}, body: {}, ...req }, res, reject);
  });

test.beforeEach(() => {
  events.length = 0;
  calls.findManyWhere.length = 0;
  calls.sent.length = 0;
  mailResult = { ok: true, messageId: "<out-1@mail>" };
  mailArgs = null;
  notifications.length = 0;
  events.push(
    sent(1, "m1"), replied(11, "m1", "I'm interested. Please share pricing."),
    sent(2, "m2"), replied(12, "m2", "Can we schedule a meeting?", { readAt: "2026-12-10T12:00:00Z" }),
    sent(3, "m3"), replied(13, "m3", "Not interested. Thanks!"),
    sent(4, "m4")
  );
});

test("list: summary counts unread, interested and meeting requests", async () => {
  const out = await run(ctrl.list, { query: { status: "replied" } });
  const s = out.body.data.summary;
  assert.equal(s.replied, 3);
  assert.equal(s.unread, 2); // m1 and m3 have no readAt
  assert.equal(s.interested, 1);
  assert.equal(s.meetingRequests, 1);
  assert.ok(out.body.data.items.every((i) => "intent" in i && "unread" in i));
  const m1 = out.body.data.items.find((i) => i.messageId === "m1");
  assert.equal(m1.intent, "INTERESTED");
  assert.equal(m1.unread, true);
  assert.match(m1.lastReplyPreview, /pricing/);
});

test("list: unread tab only asks for unread conversations", async () => {
  await run(ctrl.list, { query: { status: "replied", tab: "unread" } });
  const main = calls.findManyWhere.map((w) => w.AND).filter(Boolean).flat().filter((c) => c.messageId && c.messageId.in);
  const unreadFilter = main.find((c) => c.messageId.in.length === 2);
  assert.deepEqual([...unreadFilter.messageId.in].sort(), ["m1", "m3"]);
});

test("markRead sets readAt on all replies, and can set unread again", async () => {
  const out = await run(ctrl.markRead, { params: { id: "1" }, body: { read: true } });
  assert.equal(out.body.data.read, true);
  assert.ok(events.find((e) => e.id === 11).metadata.readAt);
  await run(ctrl.markRead, { params: { id: "1" }, body: { read: false } });
  assert.equal(events.find((e) => e.id === 11).metadata.readAt, undefined);
});

test("markAllRead only touches replies that are still unread", async () => {
  const before = events.find((e) => e.id === 12).metadata.readAt;
  const out = await run(ctrl.markAllRead, {});
  assert.equal(out.body.data.updated, 2);
  assert.equal(events.find((e) => e.id === 12).metadata.readAt, before);
  assert.ok(events.find((e) => e.id === 13).metadata.readAt);
});

test("setLabel validates the label and changes the intent", async () => {
  const bad = await run(ctrl.setLabel, { params: { id: "1" }, body: { label: "NOPE" } });
  assert.equal(bad.code, 400);
  const ok = await run(ctrl.setLabel, { params: { id: "1" }, body: { label: "follow_up" } });
  assert.equal(ok.body.data.label, "FOLLOW_UP");
  const detail = await run(ctrl.get, { params: { id: "1" } });
  assert.equal(detail.body.data.intent, "FOLLOW_UP");
  const noReply = await run(ctrl.setLabel, { params: { id: "4" }, body: { label: "INTERESTED" } });
  assert.equal(noReply.code, 409);
});

test("get: runs the analysis once, saves it and returns lead details and a suggested reply", async () => {
  const out = await run(ctrl.get, { params: { id: "1" } });
  const d = out.body.data;
  assert.equal(d.analysis.summary, "wants pricing");
  assert.equal(d.suggestedReply, "Thanks, sending pricing.");
  assert.equal(d.lead.company, "Acme");
  assert.equal(d.replies[0].text, "I'm interested. Please share pricing.");
  assert.ok(events.find((e) => e.id === 11).metadata.analysisTried);
  assert.ok(events.find((e) => e.id === 11).metadata.replyIntelligence);
});

test("get: unknown or other-organization email is 404", async () => {
  const out = await run(ctrl.get, { params: { id: "999" } });
  assert.equal(out.code, 404);
  const other = await run(ctrl.get, { params: { id: "1" }, orgId: 2 });
  assert.equal(other.code, 404);
});

test("reply: sends with Re: subject, threads to the last reply and saves the outgoing message", async () => {
  const out = await run(ctrl.reply, { params: { id: "1" }, body: { body: "Sure, pricing attached." } });
  assert.equal(out.code, 200);
  assert.equal(mailArgs.to, "rahul@acme.com");
  assert.equal(mailArgs.subject, "Re: Re: HP offers".replace("Re: Re:", "Re:"));
  assert.equal(mailArgs.inReplyTo, "<in-11@mail>");
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].link, "/inbox?conversation=1");
  assert.equal(notifications[0].type, "INBOX_REPLY_SENT");
  assert.equal(calls.sent.length, 0); // no extra SENT row: campaign "sent" numbers stay correct
  const parent = events.find((e) => e.id === 1);
  assert.equal(parent.metadata.outbound.length, 1);
  assert.equal(parent.metadata.outbound[0].text, "Sure, pricing attached.");
  assert.equal(out.body.data.outgoing.length, 1);
  assert.equal(out.body.data.outgoing[0].text, "Sure, pricing attached.");
  assert.ok(events.find((e) => e.id === 11).metadata.readAt); // answering marks it read
});

test("reply: validates input and surfaces send failures", async () => {
  assert.equal((await run(ctrl.reply, { params: { id: "1" }, body: { body: "   " } })).code, 400);
  assert.equal((await run(ctrl.reply, { params: { id: "1" }, body: { body: "x".repeat(5001) } })).code, 400);
  assert.equal((await run(ctrl.reply, { params: { id: "4" }, body: { body: "hello" } })).code, 409); // no reply yet
  mailResult = { ok: false, error: "SMTP down" };
  const failed = await run(ctrl.reply, { params: { id: "1" }, body: { body: "hello" } });
  assert.equal(failed.code, 502);
  assert.equal(notifications.length, 0);
  assert.equal(events.find((e) => e.id === 1).metadata.outbound, undefined);
});

test("reply: suppressed address is blocked", async () => {
  fakePrisma.suppression.findUnique = async () => ({ id: 1 });
  const out = await run(ctrl.reply, { params: { id: "1" }, body: { body: "hello" } });
  fakePrisma.suppression.findUnique = async () => null;
  assert.equal(out.code, 409);
  assert.equal(mailArgs, null);
});
