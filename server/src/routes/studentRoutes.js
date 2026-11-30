import express from "express";
import { getStudents } from "../controllers/studentController.js";

import { authenticate, requireRole } from "../middleware/auth.js";

const router = express.Router();

router.get("/students", authenticate, requireRole("Admin"), getStudents);

export default router;
