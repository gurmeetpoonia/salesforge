const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const protect = authMiddleware.protect || authMiddleware;
const tenantScope = require("../middleware/tenant");
const { permit } = require("../middleware/rbac");
const ctrl = require("../controllers/suppressionController");

// Public unsubscribe routes (no login)
router.get("/public/unsubscribe", ctrl.validateUnsubscribe);
router.post("/public/unsubscribe", ctrl.confirmUnsubscribe);
router.get("/public/complaint", ctrl.validateComplaint);
router.post("/public/complaint", ctrl.confirmComplaint);

// Authenticated & org-scoped routes
router.get("/stats", protect, tenantScope, ctrl.stats);
router.get("/", protect, tenantScope, ctrl.list);
router.post("/", protect, tenantScope, ctrl.addManual);
router.post("/bulk", protect, tenantScope, ctrl.addBulk);
router.delete("/:id", protect, tenantScope, permit("ADMIN"), ctrl.remove);
router.patch("/lead/:leadId/dnc", protect, tenantScope, ctrl.toggleLeadDnc);

module.exports = router;