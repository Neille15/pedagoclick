import express from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import {
  listClasses,
  getClassTerms,
  getGradebook,
  addAssessment,
  saveScore,
  syncGrade,
} from "../controllers/class.controller.js";

const router = express.Router();
const canTeach = requireRole("SubjectTeacher", "Adviser");

router.get("/my-classes", authenticate, canTeach, listClasses);
router.get("/my-classes/:assignmentId/terms", authenticate, canTeach, getClassTerms);
router.get("/my-classes/:assignmentId/grades", authenticate, canTeach, getGradebook);
router.post("/my-classes/:assignmentId/assessments", authenticate, canTeach, addAssessment);
router.put("/grades", authenticate, canTeach, saveScore);
router.post("/grades/sync", authenticate, canTeach, syncGrade);

export default router;
