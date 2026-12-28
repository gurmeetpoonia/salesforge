// API Performance data for the Monitoring module (request time, error rate, recent API errors).
// Logs, health and message status already exist in controllers/monitoring.js.
const router = require("express").Router();
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");
const { permitOrg } = require("../middleware/rbac");
const store = require("../utils/monitorStore");

router.use(protect, tenantScope, permitOrg("OWNER", "ADMIN"));

const send = (res, data) => res.json({ success: true, data });

router.get("/summary", (req, res) => send(res, store.summarize(req.orgId)));

router.get("/errors", (req, res) => send(res, store.errorsFor(req.orgId)));

router.patch("/errors/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "Invalid error id." });
  }
  const entry = store.toggleResolved(req.orgId, id);
  if (!entry) return res.status(404).json({ success: false, message: "Error entry not found." });
  return send(res, entry);
});

module.exports = router;
