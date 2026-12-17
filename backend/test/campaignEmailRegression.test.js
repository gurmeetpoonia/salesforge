
const test = require("node:test");
const assert = require("node:assert/strict");

// Test-only credentials.
process.env.GEMINI_API_KEY = "mock-key";
process.env.GEMINI_REQUEST_TIMEOUT_MS = "1000";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASS = "mock-password";

let capturedPrompt;
let capturedMail;
let geminiResponse;
let failAI = false;

const stub = (path, exports) => {
  const resolved = require.resolve(path);
  require.cache[resolved] = {
    id: resolved,
    filename: resolved,
    loaded: true,
    exports,
  };
};

// Mock Gemini to prevent real API calls.
stub("@google/genai", {
  GoogleGenAI: class {
    constructor() {
      this.models = {
        generateContent: async (request) => {
          capturedPrompt = request.contents[0].parts[0].text;

          if (failAI) {
            throw new Error("Mock AI unavailable");
          }

          return {
            text: JSON.stringify(geminiResponse),
          };
        },
      };
    }
  },
});

// Mock SMTP to prevent real emails.
stub("nodemailer", {
  createTransport: () => ({
    sendMail: async (mail) => {
      capturedMail = mail;
      return { messageId: "mock-email-id" };
    },
  }),
});

stub("../services/suppressionService", {
  appendUnsubscribeFooter: (html) => html,
});

stub("../utils/emailTracking", {
  trackLinks: (html) => html,
  addOpenPixel: (html) => html,
});

const {
  personalizeCampaignEmail,
  generateCampaignDraftOptions,
} = require("../services/aiEmailService");

const {
  sendCampaignEmail,
} = require("../services/emailService");

test("personalized email prompt requires actual name and formatting", async () => {
  geminiResponse = {
    subject: "Recruitment assistance",
    body: "<p>Hi Priya,</p><p>Thank you.</p>",
  };

  const result = await personalizeCampaignEmail({
    name: "Priya",
    company: "Acme Technologies",
    campaignName: "Recruitment Outreach",
  });

  assert.ok(capturedPrompt.includes("Name: Priya"));
  assert.ok(capturedPrompt.includes("lead's real name"));
  assert.ok(capturedPrompt.includes('use "Hello,"'));
  assert.ok(capturedPrompt.includes("{{name}}"));
  assert.ok(capturedPrompt.includes("[Name]"));
  assert.ok(capturedPrompt.includes("NEVER write placeholders"));
  assert.ok(capturedPrompt.includes("short paragraphs separated by a blank line"));
  assert.ok(capturedPrompt.includes("HTML-safe plain email text"));

  assert.equal(result.body, "Hi Priya,\n\nThank you.");
});

test("two-draft prompt requires recipient name and clean formatting", async () => {
  geminiResponse = {
    drafts: [
      {
        subject: "Recruitment assistance",
        body: "Hi Priya,<br>Can we connect?",
      },
      {
        subject: "Improve hiring",
        body: "<p>Hi Priya,</p><p>Thank you.</p>",
      },
    ],
  };

  const drafts = await generateCampaignDraftOptions({
    campaignName: "Recruitment Outreach",
    lead: { name: "Priya" },
  });

  assert.ok(capturedPrompt.includes("name=Priya"));
  assert.ok(capturedPrompt.includes("lead's real name"));
  assert.ok(capturedPrompt.includes('use "Hello,"'));
  assert.ok(capturedPrompt.includes("[Name]"));
  assert.ok(capturedPrompt.includes("short paragraphs separated by a blank line"));
  assert.ok(capturedPrompt.includes("plain text bodies"));

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].body, "Hi Priya,\nCan we connect?");
  assert.equal(drafts[1].body, "Hi Priya,\n\nThank you.");
});

test("sent email and Inbox callback receive the same cleaned body", async () => {
  failAI = true;
  let inboxContent;

  try {
    const sent = await sendCampaignEmail({
      lead: {
        name: "Priya",
        email: "priya@example.com",
      },
      campaign: {
        name: "Recruitment Outreach",
        actions: [
          {
            type: "SEND_EMAIL",
            subject: "Recruitment assistance",
            body: "<p>Hi Priya,</p><p>Thank you.</p>",
          },
        ],
      },
      enrollment: {
        currentStep: 0,
      },
      onSent: (content) => {
        inboxContent = content;
      },
    });

    const expected = "Hi Priya,\n\nThank you.";

    assert.equal(sent, true);
    assert.equal(capturedMail.text, expected);
    assert.equal(inboxContent.body, expected);
    assert.equal(
      capturedMail.html,
      "Hi Priya,<br><br>Thank you."
    );
  } finally {
    failAI = false;
  }
});
