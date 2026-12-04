import express from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import {
  addAssignment,
  assignAdviser,
  changeRole,
  changeStatus,
  changeTerm,
  createUser,
  getAudit,
  getOptions,
  listAssignments,
  listUsers,
  reassign,
  removeAssignment,
  resetPassword,
} from "../controllers/admin.controller.js";
import { createSchoolYear, setCurrentSchoolYear } from "../controllers/schoolYear.controller.js";

const router = express.Router();
router.use(authenticate, requireRole("Admin"));
router.get("/users", listUsers);
router.post("/users", createUser);
router.patch("/users/:userId/status", changeStatus);
router.patch("/users/:userId/role", changeRole);
router.put("/users/:userId/password", resetPassword);
router.get("/options", getOptions);
router.get("/assignments", listAssignments);
router.post("/assignments", addAssignment);
router.patch("/assignments/:assignmentId/teacher", reassign);
router.delete("/assignments/:assignmentId", removeAssignment);
router.put("/adviser-assignments", assignAdviser);
router.post("/school-years", createSchoolYear);
router.patch("/school-years/:yearId/current", setCurrentSchoolYear);
router.patch("/terms/:termId", changeTerm);
router.get("/audit", getAudit);
export default router;
