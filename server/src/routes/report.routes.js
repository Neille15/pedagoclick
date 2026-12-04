import express from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import {
  getReportOptions,
  getAdvisoryStudents,
  getReport,
} from "../controllers/report.controller.js";

const router = express.Router();
const adviser = requireRole("Adviser");
router.get("/advisory/years", authenticate, adviser, getReportOptions);
router.get("/advisory/students", authenticate, adviser, getAdvisoryStudents);
router.get("/students/:studentNumber/report", authenticate, adviser, getReport);
export default router;
