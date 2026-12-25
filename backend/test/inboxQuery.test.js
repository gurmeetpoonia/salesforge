// Runs the inbox insights SQL on a real in-memory Postgres (PGlite). Skipped when @electric-sql/pglite
// is not installed:  npm i -D @electric-sql/pglite   (optional, dev only)
const test = require("node:test");
const assert = require("node:assert");
const q = require("../services/inboxQuery");

let PGlite;
try {
  ({ PGlite } = require("@electric-sql/pglite"));
} catch {
  /* not installed */
}

const setup = async () => {
  const pg = new PGlite();
  await pg.exec(`
    CREATE TYPE "EmailEventType" AS ENUM ('SENT','OPENED','CLICKED','BOUNCED','REPLIED');
    CREATE TABLE email_events (id serial primary key, "orgId" int, type "EmailEventType" NOT NULL, recipient text NOT NULL,
      subject text, "messageId" text, metadata jsonb, "createdAt" timestamp NOT NULL DEFAULT now());`);
  const db = { $queryRawUnsafe: async (sql, ...p) => (await pg.query(sql, p)).rows };
  const ev = (org, type, rcpt, mid, meta, hoursAgo) =>
    pg.query(
      `INSERT INTO email_events ("orgId", type, recipient, subject, "messageId", metadata, "createdAt")
       VALUES ($1, $2, $3, 'Hello', $4, $5::jsonb, now() - ($6 || ' hours')::interval)`,
      [org, type, rcpt, mid, meta ? JSON.stringify(meta) : null, String(hoursAgo)]
    );
  // org 1: a replied (unread), b bounced, c waiting (campaign 2), d non-campaign mail, e replied then bounced
  await ev(1, "SENT", "a@x.com", "m-a", { campaignId: 1 }, 30);
  await ev(1, "REPLIED", "a@x.com", "m-a", { replyText: "yes" }, 28);
  await ev(1, "SENT", "b@x.com", "m-b", { campaignId: 1 }, 20);
  await ev(1, "BOUNCED", "b@x.com", "m-b", null, 19);
  await ev(1, "SENT", "c@y.com", "m-c", { campaignId: 2 }, 10);
  await ev(1, "SENT", "d@y.com", "m-d", { campaignId: "abc" }, 10);
  await ev(1, "SENT", "e@y.com", "m-e", {}, 10);
  await ev(1, "SENT", "f@y.com", "m-f", { campaignId: 2 }, 5);
  await ev(1, "REPLIED", "f@y.com", "m-f", { body: "ok", readAt: "2026-01-01T00:00:00Z" }, 4);
  await ev(1, "BOUNCED", "f@y.com", "m-f", null, 4);
  await ev(2, "SENT", "z@z.com", "m-z", { campaignId: 1 }, 5); // other org
  return db;
};

test("inboxQuery.insights: 14-day trend and median reply time (real Postgres)", { skip: !PGlite }, async () => {
  const db = await setup();
  const ins = await q.insights(db, 1, { days: 14 });
  assert.strictEqual(ins.trend.length, 14);
  assert.strictEqual(ins.trend.reduce((n, d) => n + d.sent, 0), 4); // a, b, c, f (bad campaignId / other org excluded)
  assert.strictEqual(ins.medianReplyHours, 1.5); // a: 2h, f: 1h
  const c2 = await q.insights(db, 1, { campaignId: 2 });
  assert.strictEqual(c2.trend.reduce((n, d) => n + d.sent, 0), 2);
  assert.strictEqual(c2.medianReplyHours, 1);
  const other = await q.insights(db, 2);
  assert.strictEqual(other.trend.reduce((n, d) => n + d.sent, 0), 1);
  assert.strictEqual(other.medianReplyHours, null);
});
