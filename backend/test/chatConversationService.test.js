const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getConversationTitle,
  normalizeMessages,
} = require("../services/chatConversationService");

test("conversation messages keep only valid sender and text fields", () => {
  assert.deepEqual(
    normalizeMessages([
      { sender: "user", text: "How do I add a lead?", extra: "ignored" },
      { sender: "bot", text: "Open Leads." },
    ]),
    [
      { sender: "user", text: "How do I add a lead?" },
      { sender: "bot", text: "Open Leads." },
    ],
  );
});

test("conversation messages reject malformed or oversized histories", () => {
  assert.throws(
    () => normalizeMessages([{ sender: "admin", text: "private" }]),
    /user\/bot sender/,
  );
  assert.throws(() => normalizeMessages([]), /between 1 and/);
  assert.throws(
    () => normalizeMessages([{ sender: "user", text: "x".repeat(20001) }]),
    /1 to 20000/,
  );
});

test("conversation titles use the first user prompt and are capped", () => {
  assert.equal(
    getConversationTitle([
      { sender: "bot", text: "Welcome" },
      { sender: "user", text: "  Where are my leads?  " },
    ]),
    "Where are my leads?",
  );
  assert.equal(getConversationTitle([{ sender: "bot", text: "Welcome" }]), "New chat");
  assert.equal(
    getConversationTitle([{ sender: "user", text: "x".repeat(140) }]).length,
    120,
  );
});
