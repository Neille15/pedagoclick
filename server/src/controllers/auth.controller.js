import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { pool } from "../db/pool.js";

import { hasAcademicCorrection } from "../db/academicSchema.js";

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  throw new Error("Set JWT_SECRET in server/.env.");
}

export async function login(req, res, next) {
  const { username, password } = req.body ?? {};

  if (
    typeof username !== "string" || !username.trim() ||
    typeof password !== "string" || !password ||
    Buffer.byteLength(password) > 72
  ) {
    return res.status(400).json({ error: "Enter a valid username and password." });
  }

  try {
    const hasAliases = await hasAcademicCorrection(pool);
    const { rows } = await pool.query(
      `SELECT user_id, password_hash, user_role, account_status, token_version
       FROM public.users
       WHERE ${hasAliases ? "user_id = academic.login_user_id($1)" : "username = $1"}`,
      [username.trim()],
    );
    const user = rows[0];

    if (
      !user ||
      user.account_status !== "Active" ||
      !(await bcrypt.compare(password, user.password_hash))
    ) {
      return res.status(401).json({ error: "Invalid username or password." });
    }

    const token = jwt.sign({ version: user.token_version }, jwtSecret, {
      subject: String(user.user_id),
      algorithm: "HS256",
      expiresIn: "8h",
    });

    res.set("Cache-Control", "no-store");
    return res.json({ token, role: user.user_role });
  } catch (error) {
    next(error);
  }
}