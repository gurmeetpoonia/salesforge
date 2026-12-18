const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateRecipientProbability,
  rankTopClickedRecipients,
  summarizeCampaignPerEmailEngagement,
  getOrgEngagementInsights,
} = require("../services/emailEngagementProbabilityService");

test("calculateRecipientProbability ranks active recipients above non-engaged and suppressed ones", () => {
  const high = calculateRecipientProbability({
    sent: 2, uniqueOpened: 2, uniqueClicked: 2, uniqueReplied: 2,
    openCount: 3, clickCount: 3, replyCount: 2,
  });
  const warm = calculateRecipientProbability({
    sent: 2, uniqueOpened: 1, uniqueClicked: 0, uniqueReplied: 0,
    openCount: 1, clickCount: 0, replyCount: 0,
  });
  const cold = calculateRecipientProbability({
    sent: 3, uniqueOpened: 0, uniqueClicked: 0, uniqueReplied: 0,
  });
  const suppressed = calculateRecipientProbability({
    sent: 2, uniqueOpened: 2, uniqueClicked: 1, uniqueReplied: 1,
    suppressed: true,
  });

  assert.equal(high.tier, "high");
  assert.ok(high.overallProbability > warm.overallProbability);
  assert.ok(warm.overallProbability > cold.overallProbability);
  assert.equal(suppressed.overallProbability, 0);
  assert.equal(suppressed.tier, "suppressed");
});

test("rankTopClickedRecipients ranks recipients by total clicks descending", () => {
  const ranked = rankTopClickedRecipients([
    { type: "CLICKED", recipient: "b@example.com", messageId: "m1" },
    { type: "CLICKED", recipient: "A@example.com", messageId: "m1" },
    { type: "CLICKED", recipient: "a@example.com", messageId: "m2" },
    { type: "OPENED", recipient: "c@example.com", messageId: "m3" },
  ]);

  assert.deepEqual(ranked, [
    { recipient: "a@example.com", clicks: 2, uniqueEmailsClicked: 2 },
    { recipient: "b@example.com", clicks: 1, uniqueEmailsClicked: 1 },
  ]);
});

test("summarizeCampaignPerEmailEngagement computes Yes/No flags and counts per recipient", () => {
  const map = summarizeCampaignPerEmailEngagement([
    { id: 1, type: "SENT", recipient: "lead@example.com", messageId: "m1" },
    { id: 2, type: "OPENED", recipient: "lead@example.com", messageId: "m1" },
    { id: 3, type: "OPENED", recipient: "lead@example.com", messageId: "m1" },
    { id: 4, type: "CLICKED", recipient: "lead@example.com", messageId: "m1" },
    { id: 5, type: "REPLIED", recipient: "lead@example.com", messageId: "m1" },
  ]);

  const row = map.get("lead@example.com");
  assert.equal(row.opened, true);
  assert.equal(row.openCount, 2);
  assert.equal(row.clicked, true);
  assert.equal(row.clickCount, 1);
  assert.equal(row.replied, true);
  assert.equal(row.replyCount, 1);
});

test("getOrgEngagementInsights returns topClicked, topReplied, and topPredicted recipients", async () => {
  const fakePrisma = {
    emailEvent: {
      findMany: async () => [
        { id: 1, type: "SENT", recipient: "hot@example.com", messageId: "m1", createdAt: new Date() },
        { id: 2, type: "OPENED", recipient: "hot@example.com", messageId: "m1", createdAt: new Date() },
        { id: 3, type: "CLICKED", recipient: "hot@example.com", messageId: "m1", createdAt: new Date() },
        { id: 4, type: "CLICKED", recipient: "hot@example.com", messageId: "m1", createdAt: new Date() },
        { id: 5, type: "REPLIED", recipient: "hot@example.com", messageId: "m1", createdAt: new Date() },
        { id: 6, type: "SENT", recipient: "cold@example.com", messageId: "m2", createdAt: new Date() },
      ],
    },
    lead: {
      findMany: async () => [
        { id: 10, name: "Hot Lead", email: "hot@example.com", companyName: "Acme", status: "qualified", doNotContact: false },
        { id: 11, name: "Cold Lead", email: "cold@example.com", companyName: "Beta", status: "new", doNotContact: false },
      ],
    },
    suppression: { findMany: async () => [] },
  };

  const result = await getOrgEngagementInsights(fakePrisma, 1);
  assert.equal(result.topClickedRecipients[0].recipient, "hot@example.com");
  assert.equal(result.topClickedRecipients[0].clicks, 2);
  assert.equal(result.topRepliedRecipients[0].recipient, "hot@example.com");
  assert.equal(result.topPredictedRecipients[0].email, "hot@example.com");
  assert.equal(result.topPredictedRecipients[0].tier, "high");
});
