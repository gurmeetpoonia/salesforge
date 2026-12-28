const test = require("node:test");
const assert = require("node:assert/strict");
const { buildChatKnowledgeContext } = require("../services/chatKnowledgeService");

test("chat knowledge selects CRM guidance relevant to the question", () => {
  const context = buildChatKnowledgeContext({
    message: "Why are my campaign opens not being tracked?",
  });

  assert.match(context, /Campaigns and campaign optimization/);
  assert.match(context, /Tracking metrics may be unavailable/);
  assert.doesNotMatch(context, /Contacts and organizations/);
});

test("chat knowledge covers the lead import flow", () => {
  const context = buildChatKnowledgeContext({ message: "How do I import a CSV of leads?" });

  assert.match(context, /Leads \(/);
  assert.match(context, /not saved automatically/);
});

test("recent user history provides context for a follow-up question", () => {
  const context = buildChatKnowledgeContext({
    message: "Where do I find that?",
    history: [
      { sender: "user", text: "How do I set up an automation workflow?" },
      { sender: "bot", text: "Open the Workflows page." },
    ],
  });

  assert.match(context, /Sequences and workflows/);
});

test("bot history is ignored and unknown questions receive safe overview guidance", () => {
  const context = buildChatKnowledgeContext({
    message: "Can you help me?",
    history: [{ sender: "bot", text: "Open Campaigns to review optimization." }],
  });

  assert.match(context, /SalesForge overview/);
  assert.doesNotMatch(context, /Campaigns and campaign optimization/);
  assert.match(context, /Do not invent features/);
});

test("chat guidance provides structured troubleshooting without encouraging guesses", () => {
  const context = buildChatKnowledgeContext({
    message: "My email replies are not showing in the inbox.",
  });

  assert.match(context, /briefly state the most likely cause/);
  assert.match(context, /explain how to verify whether they worked/);
  assert.match(context, /ask one focused clarifying question/);
  assert.match(context, /label possibilities as possibilities/);
  assert.match(context, /non-sensitive error or result/);
});

test("current route informs the answer without implying access to live records", () => {
  const context = buildChatKnowledgeContext({
    message: "Can you access the Leads page?",
    pathname: "/leads",
  });

  assert.match(context, /currently viewing the Leads page \(\/leads\)/);
  assert.match(context, /route tells you only which page is open/);
  assert.match(context, /cannot access or change the user's live CRM records/);
});

test("nested CRM routes resolve to the most specific known page without exposing record IDs", () => {
  const context = buildChatKnowledgeContext({
    message: "How do I update this?",
    pathname: "/leads/record-123?tab=activity",
  });

  assert.match(context, /currently viewing the Leads page \(\/leads\)/);
  assert.doesNotMatch(context, /record-123/);
});
