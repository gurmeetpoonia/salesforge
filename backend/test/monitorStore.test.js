const test = require("node:test");
const assert = require("node:assert/strict");
const store = require("../utils/monitorStore");

const req = (orgId, method = "GET", path = "/api/leads") => ({ orgId, method, originalUrl: path });
const res = (statusCode, errorMessage) => ({ statusCode, locals: errorMessage ? { errorMessage } : {} });

test("record keeps only authenticated org requests and skips monitoring routes", () => {
  store.reset();
  store.record({ method: "GET", originalUrl: "/api/leads" }, res(200), 5);
  store.record(req(1, "GET", "/api/monitoring/summary"), res(200), 5);
  store.record(req(1), res(200), 10);
  assert.equal(store.list(1).length, 1);
});

test("summary is scoped to one organization", () => {
  store.reset();
  store.record(req(1), res(200), 10);
  store.record(req(1), res(500, "boom"), 30);
  store.record(req(2), res(200), 100);
  const s = store.summarize(1);
  assert.equal(s.requests, 2);
  assert.equal(s.errorRate, 50);
  assert.equal(s.successRate, 50);
  assert.equal(s.responseMs, 20);
  assert.equal(store.summarize(2).requests, 1);
});

test("summary returns null values when there is no data", () => {
  store.reset();
  const s = store.summarize(9);
  assert.equal(s.requests, 0);
  assert.equal(s.errorRate, null);
  assert.equal(s.responseMs, null);
  assert.deepEqual(s.series, []);
});

test("errors list hides INFO rows and resolve works only inside the same organization", () => {
  store.reset();
  store.record(req(1), res(200), 5);
  store.record(req(1, "POST", "/api/x"), res(404), 5);
  const [err] = store.errorsFor(1);
  assert.equal(err.level, "WARN");
  assert.equal(store.toggleResolved(2, err.id), null);
  assert.equal(store.toggleResolved(1, err.id).resolved, true);
  assert.equal(store.toggleResolved(1, err.id).resolved, false);
});

test("store is capped", () => {
  store.reset();
  for (let i = 0; i < store.MAX_ENTRIES + 5; i += 1) store.record(req(1), res(200), 1);
  assert.equal(store.list(1).length, store.MAX_ENTRIES);
});
