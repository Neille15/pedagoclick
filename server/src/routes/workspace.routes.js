import express from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { getWorkspace } from "../controllers/workspace.controller.js";

const router = express.Router();
router.get(
  "/workspace",
  authenticate,
  requireRole("Admin", "Adviser", "SubjectTeacher"),
  getWorkspace,
);
export default router;
