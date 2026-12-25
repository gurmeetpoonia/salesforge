const test = require("node:test");
const assert = require("node:assert/strict");

const calls = [];
const stub = (path, exports) => {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};
const capture = async (args) => { calls.push(args); return { count: 1 }; };
stub("../config/postgres", { prisma: {
  user: { findMany: async ({ where }) => {
    assert.equal(where.organizationId, 2);
    return where.id.in.filter(id => id === 7).map(id => ({ id }));
  } },
  notification: { updateMany: capture, deleteMany: capture, findFirst: capture },
} });
stub("../services/emailService", {});
stub("../services/pushService", {});
const service = require("../services/notificationService");

test("a broadcast rejects mixed organizations before writing any rows", async () => {
  const { broadcast } = require("../controllers/notificationController");
  const req = { orgId: 2, user: { id: 7 }, body: { userIds: [7, 8], message: "Demo" } };
  const result = await new Promise((resolve, reject) => {
    broadcast(req, { status: code => ({ json: body => resolve({ code, body }) }) }, reject);
  });
  assert.equal(result.code, 400);
  assert.equal(result.body.success, false);
});

test("mark read only touches unread rows and records the first read time", async () => {
  calls.length = 0;
  await service.markNotificationRead("4", 7, 2);
  const scope = { userId: 7, OR: [{ orgId: 2 }, { orgId: null }] };
  assert.deepEqual(calls[0].where, { id: 4, ...scope, is_read: false });
  assert.equal(calls[0].data.is_read, true);
  assert.ok(calls[0].data.readAt instanceof Date);
  assert.deepEqual(calls[1].where, { id: 4, ...scope });
});

test("bulk read and deletion preserve tenant and recipient scope", async () => {
  calls.length = 0;
  await service.markAllNotificationsRead(7, 2);
  await service.deleteNotification(4, 7, 2);
  await service.deleteAllNotifications(7, 2);
  assert.equal(calls[0].where.is_read, false);
  assert.ok(calls[0].data.readAt instanceof Date);
  assert.equal(calls[1].where.id, 4);
  for (const { where } of calls) {
    assert.equal(where.userId, 7);
    assert.deepEqual(where.OR, [{ orgId: 2 }, { orgId: null }]);
  }
});
