import express from "express";
import { authenticate, requireRole } from "../middleware/auth.js";
import {
  addAssignment, changeStatus, changeTerm, createUser, getAudit, getOptions,
  listAssignments, listUsers, reassign, removeAssignment, resetPassword,
} from "../controllers/adminController.js";

const router = express.Router();
router.use(authenticate, requireRole("Admin"));
router.get("/users", listUsers);
router.post("/users", createUser);
router.patch("/users/:userId/status", changeStatus);
router.put("/users/:userId/password", resetPassword);
router.get("/options", getOptions);
router.get("/assignments", listAssignments);
router.post("/assignments", addAssignment);
router.patch("/assignments/:assignmentId/teacher", reassign);
router.delete("/assignments/:assignmentId", removeAssignment);
router.patch("/terms/:termId", changeTerm);
router.get("/audit", getAudit);
export default router;
