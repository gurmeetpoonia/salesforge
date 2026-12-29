const test = require("node:test");
const assert = require("node:assert/strict");
const { activity } = require("../services/activityNotifications");
const bus = require("../services/eventBus");

function fixture() {
  const rows = [];
  const db = {
    rows,
    user: {
      findFirst: async ({ where }) => where.organizationId === 2 && where.id === 7 ? { id: 7 } : null,
      findMany: async ({ where }) => where.organizationId === 2 ? [{ id: 7 }] : [],
    },
    workflow: {
      findFirst: async ({ where }) => where.orgId === 2 && where.id === 4 ? { userId: 7, name: "Demo" } : null,
    },
    notificationPreference: { findFirst: async () => null },
    notification: { create: async ({ data }) => {
      if (data.eventKey && rows.some(row => row.eventKey === data.eventKey)) {
        throw Object.assign(new Error("duplicate"), { code: "P2002" });
      }
      const row = { id: rows.length + 1, ...data };
      rows.push(row);
      return row;
    } },
  };
  return db;
}

const context = { userId: 7, orgId: 2 };

test("campaign events persist before SSE and repeated deliveries are idempotent", async () => {
  const db = fixture();
  const received = [];
  const off = bus.subscribe("user:7", e => received.push([e.event, e.payload.id, db.rows.length]));
  try {
    for (const type of ["CAMPAIGN_COMPLETED", "CAMPAIGN_CANCELLED"]) {
      const args = { ...context, campaignId: 4, name: "Demo", key: 4 };
      await activity(type, args, db);
      await activity(type, args, db);
    }
    assert.deepEqual(received, [["notification.new", 1, 1], ["notification.new", 2, 2]]);
    assert.equal(db.rows[0].link, "/campaigns?campaignId=4");
  } finally { off(); }
});

test("reply goes to the scoped campaign owner and does not expose IMAP keys", async () => {
  const db = fixture();
  const args = { orgId: 2, userId: 99, campaignId: 4, conversationId: 11, key: "<private@mail>" };
  await activity("CAMPAIGN_REPLY", args, db);
  await activity("CAMPAIGN_REPLY", args, db);
  await activity("CAMPAIGN_REPLY", { ...args, key: "another" }, db);
  await activity("CAMPAIGN_REPLY", { ...args, campaignId: 5 }, db);
  assert.equal(db.rows.length, 2);
  assert.equal(db.rows[0].userId, 7);
  assert.equal(db.rows[0].link, "/inbox?conversation=11");
  assert.doesNotMatch(JSON.stringify(db.rows), /private@mail/);
});

test("invalid recipients and disabled in-app preferences receive nothing", async () => {
  const db = fixture();
  await activity("SCRAPER_FAILED", { ...context, orgId: 9 }, db);
  await activity("SCRAPER_FAILED", { ...context, userId: 8 }, db);
  db.notificationPreference.findFirst = async () => ({ enabled: false });
  await activity("SCRAPER_COMPLETED", { ...context, count: 1, saved: 1 }, db);
  assert.equal(db.rows.length, 0);
});

test("module notifications link to existing pages", async () => {
  const db = fixture();
  for (const [type, link] of Object.entries({
    LEADS_IMPORTED: "/leads", LEADS_UPDATED: "/leads", LEADS_DELETED: "/leads",
    SCRAPER_COMPLETED: "/leads", SCRAPER_FAILED: "/leads", LEAD_ENRICHED: "/leads/3",
    SUPPRESSION_REMOVED: "/settings/suppressions", INBOX_REPLY_SENT: "/inbox?conversation=13",
  })) {
    const row = await activity(type, { ...context, id: 4, name: "Demo", count: 2, saved: 1,
      leadId: 3, conversationId: 13 }, db);
    assert.equal(row.link, link);
    assert.doesNotMatch(row.message, /undefined/);
  }
});

test("public suppression targets organization administrators", async () => {
  const db = fixture();
  await activity("SUPPRESSION_SAVED", { orgId: 2, reason: "COMPLAINT", id: 3 }, db);
  assert.equal(db.rows[0].userId, 7);
  assert.equal(db.rows[0].link, "/settings/suppressions");
});

test("retrying a hard bounce creates just one notification per owner and admin", async () => {
  const db = fixture();
  db.user.findMany = async ({ where }) => {
    assert.equal(where.organizationId, 2);
    assert.deepEqual(new Set(where.role.in), new Set(["OWNER", "ADMIN"]));
    return [{ id: 7 }, { id: 8 }];
  };
  db.user.findFirst = async ({ where }) => ({ id: where.id });
  const event = { orgId: 2, reason: "BOUNCED", id: 3, key: [3, "BOUNCED"] };
  await activity("SUPPRESSION_SAVED", event, db);
  await activity("SUPPRESSION_SAVED", event, db);
  assert.deepEqual(db.rows.map(row => row.userId).sort(), [7, 8]);
  assert.equal(new Set(db.rows.map(row => row.eventKey)).size, 2);
});

test("notification write failure does not replay the underlying action", async (t) => {
  const db = fixture();
  const warn = t.mock.method(require("../utils/logger"), "warn", () => {});
  db.notification.create = async () => { throw new Error("offline"); };
  assert.equal(await activity("SCRAPER_FAILED", context, db), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls[0].arguments, [
    "notification.activity_failed", { ...context, type: "SCRAPER_FAILED", code: "Error" },
  ]);
});
