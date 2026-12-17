const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFallbackCampaignEmail } = require("../services/emailService");

test("fallback campaign email never prints internal campaign description metadata", () => {
  const result = buildFallbackCampaignEmail({
    lead: { name: "Aarav", companyName: "Acme Corp" },
    campaign: {
      name: "Q4 Outreach",
      description:
        "Campaign goal: replies. Email tone: professional. Campaign keywords: CRM. Campaign owner direction: Ask for meeting. Automated outreach campaign via Gemini AI.",
    },
    senderName: "Ujjwal",
  });

  assert.equal(result.subject, "Following up: Q4 Outreach");
  assert.match(result.body, /^Hi Aarav,/);
  assert.match(result.body, /regarding Q4 Outreach at Acme Corp\./);
  assert.doesNotMatch(result.body, /Campaign goal:/i);
  assert.doesNotMatch(result.body, /Email tone:/i);
  assert.doesNotMatch(result.body, /Campaign keywords:/i);
  assert.doesNotMatch(result.body, /Campaign owner direction:/i);
  assert.doesNotMatch(result.body, /Automated outreach campaign/i);
  assert.doesNotMatch(result.body, /Gemini AI/i);
});

test("fallback campaign email preserves an approved draft and its link", () => {
  const result = buildFallbackCampaignEmail({
    lead: { name: "Aarav", companyName: "Acme Corp" },
    campaign: {
      name: "Q4 Outreach",
      description: "Campaign goal: clicks. Automated outreach campaign via Gemini AI.",
    },
    selectedDraft: {
      subject: "Quick intro",
      body: "Hi Aarav,\n\nCheck out https://example.com/demo when you have a minute.\n\nBest,\n[Your Name]",
    },
    senderName: "Ujjwal",
  });

  assert.equal(result.subject, "Quick intro");
  assert.match(result.body, /https:\/\/example\.com\/demo/);
  assert.match(result.body, /Ujjwal/);
  assert.doesNotMatch(result.body, /\[Your Name\]/);
  assert.doesNotMatch(result.body, /Campaign goal:/i);
});
