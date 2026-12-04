import express from "express";
import { rateLimit } from "express-rate-limit";
import { login } from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

const router = express.Router();
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many sign-in attempts. Try again later." },
});

router.post("/login", loginLimit, login);
router.get("/me", authenticate, (req, res) => res.json(req.user));

export default router;
