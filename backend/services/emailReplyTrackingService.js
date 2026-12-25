const { prisma } = require("../config/postgres");
const { AppError } = require("../middleware/errorHandler");

const normalizeEmailAddress = (value) => {
  if (typeof value !== "string") return "";
  const bracketed = value.match(/<([^<>]+)>/);
  const address = (bracketed ? bracketed[1] : value).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : "";
};

const rankTopRepliedRecipients = (events = [], limit = 10) => {
  const replyCounts = new Map();
  for (const event of events) {
    if (event.type !== "REPLIED") continue;
    const recipient = normalizeEmailAddress(event.recipient);
    if (!recipient) continue;
    replyCounts.set(recipient, (replyCounts.get(recipient) || 0) + 1);
  }
  return [...replyCounts.entries()]
    .map(([recipient, replies]) => ({ recipient, replies }))
    .sort((left, right) =>
      right.replies - left.replies ||
      left.recipient.localeCompare(right.recipient)
    )
    .slice(0, Math.max(0, limit));
};

const getMessageIdCandidates = (...values) => {
  const candidates = new Set();
  const addCandidate = (value) => {
    if (typeof value !== "string") return;
    const matches = value.match(/<[^<>]+>|[^\s,<>]+@[^\s,<>]+/g) || [];
    for (const match of matches) {
      const id = match.replace(/^<|>$/g, "").trim();
      if (id) {
        candidates.add(id);
        candidates.add(`<${id}>`);
      }
    }
  };

  values.flat(Infinity).forEach(addCandidate);
  return [...candidates];
};

const markEnrollmentReplied = async (sentEvent) => {
  const metadata = sentEvent.metadata || {};
  const enrollmentId = Number(metadata.enrollmentId);
  if (!Number.isInteger(enrollmentId) || enrollmentId < 1) return;

  await prisma.sequenceEnrollment.updateMany({
    where: {
      id: enrollmentId,
      email: sentEvent.recipient,
      ...(Number.isInteger(metadata.sequenceId) ? { sequenceId: metadata.sequenceId } : {}),
    },
    data: {
      status: "REPLIED",
      nextRunAt: null,
    },
  });
};

const recordCampaignReply = async (data = {}) => {
  const headers = data.headers && typeof data.headers === "object" ? data.headers : {};
  const getHeader = (name) =>
    headers[name] || headers[name.toLowerCase()] ||
    Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  const sender = normalizeEmailAddress(
    data.from || data.fromEmail || data.senderEmail || getHeader("From") || data.recipient
  );
  const replyMessageId = getMessageIdCandidates(
    data.replyMessageId || getHeader("Message-ID")
  )[0];
  const messageIdCandidates = getMessageIdCandidates(
    data.inReplyTo || getHeader("In-Reply-To"),
    data.references || getHeader("References"),
    data.messageId
  );

  if (!sender) {
    throw new AppError("A valid reply sender address is required.", 400);
  }
  if (!replyMessageId) {
    throw new AppError("replyMessageId is required to safely record a reply.", 400);
  }
  if (messageIdCandidates.length === 0) {
    throw new AppError("The reply must include the original email message ID.", 400);
  }

  const requestedOrgId = data.orgId == null ? null : Number(data.orgId);
  if (requestedOrgId !== null && (!Number.isInteger(requestedOrgId) || requestedOrgId < 1)) {
    throw new AppError("The reply organization ID is invalid.", 400);
  }

  const sentEvent = await prisma.emailEvent.findFirst({
    where: {
      type: "SENT",
      recipient: { equals: sender, mode: "insensitive" },
      messageId: { in: messageIdCandidates },
      ...(requestedOrgId === null ? {} : { orgId: requestedOrgId }),
    },
    select: {
      id: true,
      orgId: true,
      recipient: true,
      subject: true,
      messageId: true,
      metadata: true,
    },
  });

  let matchedSentEvent = sentEvent;
  if (!matchedSentEvent) {
    for (const candidateId of messageIdCandidates) {
      matchedSentEvent = await prisma.emailEvent.findFirst({
        where: {
          type: "SENT",
          recipient: { equals: sender, mode: "insensitive" },
          metadata: { path: ["smtpMessageId"], equals: candidateId },
          ...(requestedOrgId === null ? {} : { orgId: requestedOrgId }),
        },
        select: {
          id: true,
          orgId: true,
          recipient: true,
          subject: true,
          messageId: true,
          metadata: true,
        },
      });
      if (matchedSentEvent) break;
    }
  }

  if (!matchedSentEvent) {
    throw new AppError("No matching campaign email was found for this reply.", 422);
  }

  if (requestedOrgId !== null && matchedSentEvent.orgId !== requestedOrgId) {
    throw new AppError("The reply organization does not match the sent email.", 422);
  }

  const existingReply = await prisma.emailEvent.findFirst({
    where: {
      orgId: matchedSentEvent.orgId,
      type: "REPLIED",
      recipient: matchedSentEvent.recipient,
      messageId: matchedSentEvent.messageId,
      metadata: {
        path: ["replyMessageId"],
        equals: replyMessageId,
      },
    },
    select: { id: true },
  });

  if (existingReply) {
    await markEnrollmentReplied(matchedSentEvent);
    return { duplicate: true, eventId: existingReply.id, sentEvent: matchedSentEvent };
  }

  const sentMetadata = matchedSentEvent.metadata || {};
  const replyEvent = await prisma.emailEvent.create({
    data: {
      orgId: matchedSentEvent.orgId,
      type: "REPLIED",
      recipient: matchedSentEvent.recipient,
      subject: typeof data.subject === "string" ? data.subject : matchedSentEvent.subject,
      messageId: matchedSentEvent.messageId,
      metadata: {
        source: typeof data.source === "string" ? data.source : "incoming_webhook",
        replyMessageId,
        inReplyTo:
          getMessageIdCandidates(data.inReplyTo || getHeader("In-Reply-To"))[0] ||
          sentEvent.messageId,
        references: getMessageIdCandidates(data.references || getHeader("References")),
        body: typeof data.body === "string" ? data.body : typeof data.text === "string" ? data.text : "",
        syntheticTest: sentMetadata.syntheticTest === true,
        campaignId: sentMetadata.campaignId || sentMetadata.workflowId || null,
        sequenceId: sentMetadata.sequenceId || null,
        enrollmentId: sentMetadata.enrollmentId || null,
        leadId: sentMetadata.leadId || null,
      },
    },
  });

  await markEnrollmentReplied(matchedSentEvent);
  return { duplicate: false, eventId: replyEvent.id, sentEvent: matchedSentEvent };
};

module.exports = {
  getMessageIdCandidates,
  normalizeEmailAddress,
  rankTopRepliedRecipients,
  recordCampaignReply,
};
