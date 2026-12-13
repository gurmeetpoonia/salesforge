const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/inboxController");
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const { permit } = require("../middleware/rbac");

router.use(protect, tenantScope);

router.get("/", ctrl.list);
router.post("/sync", permit("MEMBER"), ctrl.sync);
router.get("/:id", ctrl.get);

module.exports = router;
