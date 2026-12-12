const test = require("node:test");
const assert = require("node:assert");
const { meter, checkLimit, periodStart } = require("../utils/planLimits");

test("meter reports remaining and percent for a capped plan", () => {
  const m = meter(125, 500);
  assert.deepStrictEqual(m, { used: 125, limit: 500, remaining: 375, percent: 25, unlimited: false, exceeded: false });
});

test("meter flags exceeded at the limit and never goes negative", () => {
  const m = meter(600, 500);
  assert.strictEqual(m.remaining, 0);
  assert.strictEqual(m.percent, 100);
  assert.strictEqual(m.exceeded, true);
});

test("meter treats Infinity/null limits as unlimited (JSON-safe)", () => {
  for (const limit of [Infinity, null, undefined]) {
    const m = meter(10, limit);
    assert.strictEqual(m.unlimited, true);
    assert.strictEqual(m.limit, null);
    assert.strictEqual(m.exceeded, false);
  }
  JSON.parse(JSON.stringify(meter(10, Infinity)));
});

test("meter matches checkLimit: blocked exactly when exceeded", () => {
  for (const used of [0, 499, 500, 501]) {
    assert.strictEqual(checkLimit("STARTER", "searches", used).allowed, !meter(used, 500).exceeded);
  }
});

test("periodStart is the first of the UTC month", () => {
  const d = periodStart();
  assert.strictEqual(d.getUTCDate(), 1);
  assert.strictEqual(d.getUTCHours(), 0);
});
