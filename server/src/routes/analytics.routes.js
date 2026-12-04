import express from "express";
import { getAdvisoryAnalytics } from "../controllers/advisoryAnalytics.controller.js";
import { getAnalytics } from "../controllers/analytics.controller.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";

const router = express.Router();
router.get(
  "/analytics",
  authenticate,
  requireRole("Admin", "Adviser", "SubjectTeacher"),
  getAnalytics,
);
router.get("/analytics/advisory", authenticate, requireRole("Adviser"), getAdvisoryAnalytics);
export default router;
