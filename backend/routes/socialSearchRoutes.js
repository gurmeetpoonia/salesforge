const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/socialSearchController");
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const { enforcePlanLimit } = require("../services/usageService");

router.use(protect, tenantScope);

router.post("/", enforcePlanLimit("searches", "searches"), ctrl.socialSearch);
router.get("/history", ctrl.history);

module.exports = router;
