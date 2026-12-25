const test = require("node:test");
const assert = require("node:assert/strict");

const sentEvent = {
  id: 21,
  orgId: 7,
  recipient: "lead@example.com",
  subject: "Campaign outreach",
  messageId: "<sent-123@example.com>",
  metadata: {
    campaignId: 15,
    sequenceId: 31,
    enrollmentId: 42,
    leadId: 56,
  },
};

const storedReplies = [];
const enrollmentUpdates = [];
let duplicateReply = null;
let allowSentMatch = true;
let sentQueryCount = 0;

const prisma = {
  emailEvent: {
    findFirst: async ({ where }) => {
      if (where.type === "SENT") {
        sentQueryCount += 1;
        if (!allowSentMatch) return null;
        const ids = where.messageId.in;
        const sender = where.recipient.equals.toLowerCase();
        return ids.includes(sentEvent.messageId) && sender === sentEvent.recipient
          ? sentEvent
          : null;
      }

      return duplicateReply;
    },
    create: async ({ data }) => {
      storedReplies.push(data);
      return { id: storedReplies.length, ...data };
    },
  },
  sequenceEnrollment: {
    updateMany: async (args) => {
      enrollmentUpdates.push(args);
      return { count: 1 };
    },
  },
};

const postgresModulePath = require.resolve("../config/postgres");
const originalPostgres = require.cache[postgresModulePath];
require.cache[postgresModulePath] = {
  id: postgresModulePath,
  filename: postgresModulePath,
  loaded: true,
  exports: { prisma },
};

const { rankTopRepliedRecipients, recordCampaignReply } = require("../services/emailReplyTrackingService");
const { AppError } = require("../middleware/errorHandler");

const reset = () => {
  storedReplies.length = 0;
  enrollmentUpdates.length = 0;
  duplicateReply = null;
  allowSentMatch = true;
  sentQueryCount = 0;
};

test.after(() => {
  if (originalPostgres) {
    require.cache[postgresModulePath] = originalPostgres;
  } else {
    delete require.cache[postgresModulePath];
  }
});

test("records a reply against the matching sent email and stops its enrollment", async () => {
  reset();

  const result = await recordCampaignReply({
    from: "Lead Person <LEAD@example.com>",
    replyMessageId: "<reply-987@example.com>",
    inReplyTo: "<sent-123@example.com>",
    subject: "Re: Campaign outreach",
    body: "Thanks, let's talk.",
  });

  assert.equal(result.duplicate, false);
  assert.equal(storedReplies.length, 1);
  assert.equal(storedReplies[0].orgId, 7);
  assert.equal(storedReplies[0].recipient, "lead@example.com");
  assert.equal(storedReplies[0].messageId, "<sent-123@example.com>");
  assert.equal(storedReplies[0].metadata.campaignId, 15);
  assert.equal(storedReplies[0].metadata.sequenceId, 31);
  assert.equal(storedReplies[0].metadata.source, "incoming_webhook");
  assert.deepEqual(enrollmentUpdates[0], {
    where: { id: 42, email: "lead@example.com", sequenceId: 31 },
    data: { status: "REPLIED", nextRunAt: null },
  });
});

test("rejects a reply from an address other than the sent recipient", async () => {
  reset();
  allowSentMatch = false;

  await assert.rejects(
    recordCampaignReply({
      from: "other@example.com",
      replyMessageId: "<reply-1@example.com>",
      inReplyTo: "<sent-123@example.com>",
    }),
    (error) => error instanceof AppError && error.statusCode === 422
  );
  assert.equal(storedReplies.length, 0);
  assert.equal(enrollmentUpdates.length, 0);
});

test("does not record a webhook retry twice", async () => {
  reset();
  duplicateReply = { id: 99 };

  const result = await recordCampaignReply({
    recipient: "lead@example.com",
    replyMessageId: "<reply-987@example.com>",
    references: "<older@example.com> <sent-123@example.com>",
  });

  assert.equal(result.duplicate, true);
  assert.equal(result.eventId, 99);
  assert.equal(storedReplies.length, 0);
  assert.equal(enrollmentUpdates.length, 1);
});

test("requires both a provider reply ID and original-message threading ID", async () => {
  reset();

  await assert.rejects(
    recordCampaignReply({
      from: "lead@example.com",
      inReplyTo: "<sent-123@example.com>",
    }),
    (error) => error instanceof AppError && error.statusCode === 400
  );
  await assert.rejects(
    recordCampaignReply({
      from: "lead@example.com",
      replyMessageId: "<reply-1@example.com>",
    }),
    (error) => error instanceof AppError && error.statusCode === 400
  );
  assert.equal(sentQueryCount, 0);
});

test("ranks recipients by reply count and excludes unknown addresses", () => {
  const ranking = rankTopRepliedRecipients([
    { type: "REPLIED", recipient: "lead-b@example.com" },
    { type: "REPLIED", recipient: "LEAD-A@example.com" },
    { type: "REPLIED", recipient: "lead-a@example.com" },
    { type: "REPLIED", recipient: "unknown" },
    { type: "OPENED", recipient: "lead-c@example.com" },
  ]);

  assert.deepEqual(ranking, [
    { recipient: "lead-a@example.com", replies: 2 },
    { recipient: "lead-b@example.com", replies: 1 },
  ]);
});
