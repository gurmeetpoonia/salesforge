const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/inboxController");
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const { permit } = require("../middleware/rbac");

router.use(protect, tenantScope);

router.get("/", ctrl.list);
const memberOnly = permit("MEMBER");
const requireMemberForVerify = (req, res, next) => {
  const shouldVerify =
    String(req.query.verify || "").toLowerCase() === "true" || req.query.verify === "1";
  if (!shouldVerify) return next();
  return memberOnly(req, res, next);
};

router.get("/status", requireMemberForVerify, ctrl.status);
router.post("/sync", permit("MEMBER"), ctrl.sync);
router.post("/read-all", permit("MEMBER"), ctrl.markAllRead);
router.get("/:id", ctrl.get);
router.post("/:id/read", permit("MEMBER"), ctrl.markRead);
router.patch("/:id/label", permit("MEMBER"), ctrl.setLabel);
router.post("/:id/reply", permit("MEMBER"), ctrl.reply);

module.exports = router;
