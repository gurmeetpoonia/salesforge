const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/teamController");
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const validate = require("../middleware/validate");
const { createEmployeeSchema } = require("../validations/teamValidation");
const { permitOrg } = require("../middleware/rbac");

// ─────────────────────────────────────────────────────────────────────────────
// Public-ish invite routes: the receiver has NO org yet, so tenantScope would
// reject them. Register these BEFORE the router-level tenantScope middleware.
// ─────────────────────────────────────────────────────────────────────────────
router.post("/invites/accept",          protect, ctrl.acceptInvite);
router.get("/invites/preview/:token",   protect, ctrl.previewInvite);

// ─────────────────────────────────────────────────────────────────────────────
// All routes below require the caller to be authenticated AND belong to an org.
// ─────────────────────────────────────────────────────────────────────────────
router.use(protect, tenantScope);

// Organization information
router.get("/org", ctrl.getOrg);
router.patch("/org", permitOrg("OWNER", "ADMIN"), ctrl.updateOrg);

// Members
router.get("/members", ctrl.listMembers);
router.post(
  "/members",
  permitOrg("OWNER", "ADMIN"),
  validate(createEmployeeSchema),
  ctrl.createEmployee,
);
router.patch("/members/:id", permitOrg("OWNER"), ctrl.updateMemberRole);
router.delete("/members/:id", permitOrg("OWNER"), ctrl.removeMember);

// Invitations
router.get("/invites", permitOrg("OWNER", "ADMIN"), ctrl.listInvites);
router.post("/invites", permitOrg("OWNER", "ADMIN"), ctrl.sendInvite);
router.delete("/invites/:id", permitOrg("OWNER", "ADMIN"), ctrl.revokeInvite);
module.exports = router;
