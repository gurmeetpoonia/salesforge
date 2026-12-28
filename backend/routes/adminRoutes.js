const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/adminController");
const { isAdmin, protect } = require("../middleware/authMiddleware");

// Admin login endpoint — supports both Email/Password and Google OAuth
router.post("/login", ctrl.adminLogin);
router.get("/dashboard", protect, isAdmin, ctrl.getDashboardSummary);
router.get("/users", protect, isAdmin, ctrl.listAllUsers);
router.patch("/users/:id", protect, isAdmin, ctrl.updateUser);
router.get("/platform-stats", protect, isAdmin, ctrl.getPlatformStats);
router.post("/system-event", protect, isAdmin, ctrl.triggerSystemEvent);
const monitoring = require("../controllers/monitoring");
const tenantScope = require("../middleware/tenant");
const { permit } = require("../middleware/rbac");
router.get("/monitoring", protect, isAdmin, monitoring.platform);
router.get("/organization-monitoring", protect, tenantScope, permit("OWNER"), monitoring.organization);
const monitoringHealth = require("../controllers/monitoringHealth");
router.get("/monitoring-health", protect, isAdmin, monitoringHealth.platform);
router.get("/organization-health", protect, tenantScope, permit("OWNER"), monitoringHealth.organization);
router.get("/server-health", protect, isAdmin, ctrl.getServerHealth);
router.get("/audit-logs", protect, isAdmin, ctrl.getAdminAuditLogs);
router.get("/monthly-report", protect, isAdmin, ctrl.generateMonthlyReport);

module.exports = router;
