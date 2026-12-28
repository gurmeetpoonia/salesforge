const asyncHandler = require("../utils/asyncHandler");
const { AppError } = require("../middleware/errorHandler");
const { prisma } = require("../config/postgres");
const {
  getConversationTitle,
  normalizeMessages,
} = require("../services/chatConversationService");

const list = asyncHandler(async (req, res) => {
  const conversations = await prisma.chatConversation.findMany({
    where: { userId: req.user.id },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });

  res.status(200).json({ success: true, data: conversations });
});

const getById = asyncHandler(async (req, res) => {
  const conversation = await prisma.chatConversation.findFirst({
    where: { id: req.params.id, userId: req.user.id },
  });
  if (!conversation) throw new AppError("Conversation not found.", 404);

  res.status(200).json({ success: true, data: conversation });
});

const create = asyncHandler(async (req, res) => {
  const messages = normalizeMessages(req.body.messages);
  const conversation = await prisma.chatConversation.create({
    data: {
      userId: req.user.id,
      title: getConversationTitle(messages),
      messages,
    },
  });

  res.status(201).json({ success: true, data: conversation });
});

const update = asyncHandler(async (req, res) => {
  if (!Array.isArray(req.body.messages)) {
    throw new AppError("Conversation messages are required.", 400);
  }
  const messages = normalizeMessages(req.body.messages);
  const result = await prisma.chatConversation.updateMany({
    where: { id: req.params.id, userId: req.user.id },
    data: {
      messages,
      title: getConversationTitle(messages),
    },
  });
  if (result.count === 0) throw new AppError("Conversation not found.", 404);

  const conversation = await prisma.chatConversation.findFirst({
    where: { id: req.params.id, userId: req.user.id },
  });
  res.status(200).json({ success: true, data: conversation });
});

const remove = asyncHandler(async (req, res) => {
  const result = await prisma.chatConversation.deleteMany({
    where: { id: req.params.id, userId: req.user.id },
  });
  if (result.count === 0) throw new AppError("Conversation not found.", 404);

  res.status(200).json({ success: true, data: { id: req.params.id } });
});

module.exports = { create, getById, list, remove, update };
