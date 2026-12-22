const test = require("node:test");
const assert = require("node:assert/strict");

const { logSkippedOnce } = require("../services/replyDetectionService");

// logger.info writes one JSON line to stdout; capture those lines.
const capture = (fn) => {
  const lines = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    lines.push(String(chunk));
    return true;
  };
  try {
    fn();
  } finally {
    process.stdout.write = original;
  }
  return lines.map((line) => JSON.parse(line));
};

const config = { user: "skip-log-test@example.com", mailbox: "INBOX" };

test("a skipped reply is logged once with its reason, sender and subject", () => {
  const logs = capture(() => {
    logSkippedOnce({ config, uid: 9001, reason: "no-matching-sent-email", from: "a@b.com", subject: "Re: Hello" });
    logSkippedOnce({ config, uid: 9001, reason: "no-matching-sent-email", from: "a@b.com", subject: "Re: Hello" });
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].msg, "reply_detection.reply_skipped");
  assert.equal(logs[0].reason, "no-matching-sent-email");
  assert.equal(logs[0].from, "a@b.com");
  assert.equal(logs[0].subject, "Re: Hello");
});

test("a different uid or a different reason is logged again", () => {
  const logs = capture(() => {
    logSkippedOnce({ config, uid: 9002, reason: "auto-reply", from: "x@y.com", subject: "Out of office" });
    logSkippedOnce({ config, uid: 9003, reason: "auto-reply", from: "x@y.com", subject: "Out of office" });
    logSkippedOnce({ config, uid: 9002, reason: "duplicate", from: "x@y.com", subject: "Out of office" });
  });
  assert.equal(logs.length, 3);
});

test("ordinary non-reply mail is not logged, but a bounce is", () => {
  const logs = capture(() => {
    logSkippedOnce({ config, uid: 9004, reason: "not-a-reply", from: "news@example.com", subject: "Newsletter" });
    logSkippedOnce({ config, uid: 9005, reason: "no-matching-sent-email", bounce: true });
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].msg, "reply_detection.bounce_skipped");
  assert.equal(logs[0].uid, 9005);
});

test("long subjects are truncated in the log", () => {
  const logs = capture(() => {
    logSkippedOnce({ config, uid: 9006, reason: "outbound-echo", from: "me@example.com", subject: "S".repeat(300) });
  });
  assert.equal(logs[0].subject.length, 80);
});
