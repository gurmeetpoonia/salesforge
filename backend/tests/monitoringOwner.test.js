const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup() {
  const calls = [];
  const query = (name, result) => async options => {
    calls.push([name, options.where]);
    return result;
  };
  const prisma = {
    auditLog: { findMany: query("audit", []) },
    activityLog: { findMany: query("activity", []) },
    emailEvent: { findMany: query("email", [{ orgId: 7, messageId: "m", recipient: "test@example.org", createdAt: new Date() }]) },
    workflowRun: { findMany: query("runs", []), count: query("count", 0) },
    $transaction: async list => Promise.all(list),
  };
  const modules = {
    "../config/postgres": { prisma },
    "../utils/asyncHandler": fn => fn,
    "../utils/response": { success: (_, body) => body },
    "../utils/monitoringSummary": require("../utils/monitoringSummary"),
  };
  const handlers = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../controllers/monitoring"), "utf8"), {
     process: { uptime: () => 10 }, require: name => modules[name], exports: handlers,
  });
  return { calls, handlers, res: { set() {}, status: code => ({ json: () => code }) } };
}

test("missing or invalid tenant cannot read platform records", async () => {
  const { calls, handlers, res } = setup();
  for (const orgId of [undefined, null, 0, -1, "7"]) {
    assert.equal(await handlers.organization({ orgId, query: { orgId: 7 } }, res), 403);
  }
  assert.equal(calls.length, 0);
});

test("owner queries use only the active organization and omit unscoped activity", async () => {
  const { calls, handlers, res } = setup();
  const body = await handlers.organization({ orgId: 7, query: { orgId: 42 } }, res);
  assert.equal(body.scope, "organization");
  assert.deepEqual(calls.map(([k]) => k), ["audit","runs","count","count","email","email"]);
  for (const [name, where] of calls) {
    assert.equal(["runs","count"].includes(name) ? where.workflow.is.orgId : where.orgId, 7);
  }
});

test("platform handler retains global activity", async () => {
  const { calls, handlers, res } = setup();
  const body = await handlers.platform({}, res);
  assert.equal(body.scope, "platform");
  assert.ok(calls.some(([k]) => k === "activity"));
});
