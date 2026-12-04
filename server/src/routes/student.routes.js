import express from "express";
import {
  getStudents,
  createStudent,
  updateStudent,
  changeSection,
  recordExit,
  readmitStudent,
  confirmYearEnd,
} from "../controllers/student.controller.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";

const router = express.Router();
const admin = [authenticate, requireRole("Admin")];

router.get("/students", ...admin, getStudents);
router.post("/students", ...admin, createStudent);
router.patch("/students/:studentNumber", ...admin, updateStudent);
router.patch("/students/enrollments/:enrollmentId/section", ...admin, changeSection);
router.post("/students/enrollments/:enrollmentId/exit", ...admin, recordExit);
router.post("/students/enrollments/:enrollmentId/readmission", ...admin, readmitStudent);
router.post("/students/year-end", ...admin, confirmYearEnd);

export default router;
