const test = require("node:test");
const assert = require("node:assert/strict");
const { performanceSummary, activity, messages } = require("../utils/monitoringSummary");

test("zero volume and unavailable counts stay distinct", () => {
  assert.equal(performanceSummary([0, 0]).rate, null);
  assert.equal(performanceSummary(undefined), null);
});
test("failure percentage uses classified runs", () => {
  assert.deepEqual(performanceSummary([1, 3]), { total: 4, failed: 1, rate: "25.0%" });
});
test("logs are sorted and exclude raw metadata", () => {
  const logs = activity([{ createdAt: 10 }], [{ createdAt: 20, user: { name: "Sam" },
    metadata: { severity: "error", privateField: "secret" } }]);
  assert.equal(logs[0].actor, "Sam");
  assert.equal(logs[0].level, "ERROR");
  assert.equal(logs[1].level, "Unspecified");
  assert.ok(!JSON.stringify(logs).includes("secret"));
});
const sent = { messageId: "abc", orgId: 1, recipient: "user@example.org", createdAt: 10 };
const reply = { ...sent, type: "REPLIED", createdAt: 20 };
test("replies match tenant, recipient, ID and time", () => {
  for (const diff of [{ orgId: 2 }, { recipient: "other" }, { messageId: "different" }, { createdAt: 9 }]) {
    assert.equal(messages([sent], [{ ...reply, ...diff }])[0].status, "Waiting");
  }
  assert.equal(messages([sent], [reply])[0].status, "Replied");
});
test("latest matching event wins and absent IDs remain unlinked", () => {
  const result = messages([sent, { ...sent, messageId: null }], [{ ...reply, type: "BOUNCED", createdAt: 30 }, reply]);
  assert.deepEqual(result.map(r => r.status), ["Bounced", "Unlinked"]);
});
