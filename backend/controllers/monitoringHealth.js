const { prisma } = require("../config/postgres");
const { redisClient, bullmqConnection } = require("../config/redis");
const { verifyEmail } = require("../utils/sendEmail");
const { createHealth } = require("../utils/componentHealth");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");

const read = createHealth({
  prisma, redisClient, bullmqConnection, verifyEmail,
  // Inspect only the module already initialized by server.js. Never start a second worker.
  queueSource: () => require.cache[require.resolve("../queues/findLeadsQueue")]?.exports,
});

function handler(platform) {
  return asyncHandler(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!platform && (!Number.isSafeInteger(req.orgId) || req.orgId <= 0)) {
      return res.status(403).json({ success: false, message: "Active organization required." });
    }
    return response.success(res, await read(platform));
  });
}

exports.platform = handler(true);
exports.organization = handler(false);
