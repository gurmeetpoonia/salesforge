const test = require("node:test");
const assert = require("node:assert/strict");
const { createHealth, workerStatus, cachedProbe } = require("../utils/componentHealth");

function fixture(overrides = {}) {
  return createHealth({
    prisma: { $queryRaw: async () => [1] },
    redisClient: { isReady: true, ping: async () => "PONG" },
    bullmqConnection: { status: "ready" },
    queueSource: () => ({ worker: { isRunning: () => true } }),
    verifyEmail: async () => true,
    ...overrides,
  });
}

test("owner sees labels only, admins also see query latency", async () => {
  const read = fixture();
  const admin = await read(true);
  assert.ok(Number.isFinite(admin.database.latencyMs));
  assert.deepEqual(await read(false), {
    database: { status: "Operational" }, redis: { status: "Operational" },
    workers: { status: "Running" }, email: { status: "Verified" },
  });
});

test("Redis disconnect and missing credentials are distinct", async () => {
  const health = await fixture({ redisClient: { isReady: false }, verifyEmail: async () => null })(false);
  assert.equal(health.redis.status, "Unavailable");
  assert.equal(health.email.status, "Not configured");
});

test("failures are isolated and raw driver messages stay private", async () => {
  const fail = async () => { throw Error("private details"); };
  const result = await fixture({ prisma: { $queryRaw: fail }, verifyEmail: fail })(true);
  assert.equal(result.email.status, "Unavailable");
  assert.equal(result.database.status, "Unavailable");
  assert.equal(result.redis.status, "Operational");
  assert.equal(JSON.stringify(result).includes("private details"), false);
});

test("worker evidence distinguishes unknown, disconnected, paused and attached", async () => {
  const ready = { status: "ready" };
  assert.equal((await workerStatus({}, ready)).status, "Unknown");
  assert.equal((await workerStatus({}, {})).status, "Queue disconnected");
  assert.equal((await workerStatus({ isRunning: () => true, isPaused: () => true }, ready)).status, "Paused or stopped");
  assert.equal((await workerStatus({ getWorkers: async () => [] }, ready)).status, "None detected");
  assert.equal((await workerStatus({ queue: { getWorkers: async () => [{}] } }, ready)).status, "Connected");
});

test("concurrent refreshes share a verification", async () => {
  let n = 0;
  const read = fixture({ verifyEmail: async () => { n++; return true; } });
  await Promise.all([read(true), read(false), read(true)]);
  assert.equal(n, 1);
});

test("unresponsive checks have a deadline", async () => {
  const read = cachedProbe(() => new Promise(() => {}), 1000, 10);
  assert.equal((await read()).status, "Timed out");
});

test("SMTP check skips empty config and verifies without sending", async () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const env = {};
  const output = {};
  let closed = false;
  let attempted = false;
  const nodemailer = { createTransport() {
    attempted = true;
    return { verify: async () => true, close: () => { closed = true; } };
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve("../utils/sendEmail"), "utf8"), {
    require: () => nodemailer, module: output, process: { env },
  });
  assert.equal(await output.exports.verifyEmail(), null);
  assert.equal(attempted, false);
  env.SMTP_USER = "user@example.org";
  env.SMTP_PASS = "test";
  assert.equal(await output.exports.verifyEmail(), true);
  assert.equal(closed, true);
});
