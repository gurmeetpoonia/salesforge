const jwt = require("jsonwebtoken");

const generateToken = (user, sessionId) => {
  if (!user || !user.id) {
    throw new Error("generateToken requires a user object with an id.");
  }

  if (!sessionId) {
    throw new Error("generateToken requires a session ID.");
  }

  return jwt.sign(
    {
      id: user.id,
      userId: user.id,
      sid: Number(sessionId),
      email: user.email,
      role: user.role,
      name: user.name,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRE || "7d",
    },
  );
};

module.exports = generateToken;