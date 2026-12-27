const { AppError } = require("../middleware/errorHandler");

const MAX_MESSAGES = 500;
const MAX_MESSAGE_LENGTH = 20000;
const MAX_TITLE_LENGTH = 120;

const normalizeMessages = (messages) => {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new AppError(`Messages must contain between 1 and ${MAX_MESSAGES} entries.`, 400);
  }

  return messages.map((message) => {
    if (
      !message ||
      !["user", "bot"].includes(message.sender) ||
      typeof message.text !== "string" ||
      !message.text.trim() ||
      message.text.length > MAX_MESSAGE_LENGTH
    ) {
      throw new AppError("Each message needs a user/bot sender and text of 1 to 20000 characters.", 400);
    }

    return { sender: message.sender, text: message.text };
  });
};

const getConversationTitle = (messages) => {
  const firstUserMessage = messages.find((message) => message.sender === "user");
  const title = firstUserMessage?.text.trim() || "New chat";
  return title.length > MAX_TITLE_LENGTH
    ? `${title.slice(0, MAX_TITLE_LENGTH - 3)}...`
    : title;
};

module.exports = { getConversationTitle, normalizeMessages };
