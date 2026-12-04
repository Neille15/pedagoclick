import jwt from "jsonwebtoken";
import { pool } from "../db/pool.js";

export async function authenticate(req, res, next) {
  const token = req.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: "Sign in required." });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "Invalid or expired token." });
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId < 1 || userId > 2147483647 ||
      !Number.isInteger(payload.version)) {
    return res.status(401).json({ error: "Invalid token." });
  }

  const { rows } = await pool.query(
    `SELECT user_id, username, full_name, user_role
     FROM public.users
     WHERE user_id = $1 AND token_version = $2 AND account_status = 'Active'`,
    [userId, payload.version],
  );

  if (!rows[0]) return res.status(401).json({ error: "Account or session is unavailable." });
  req.user = rows[0];
  req.tokenVersion = payload.version;
  return next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.user_role)) {
      return res.status(403).json({ error: "You do not have access." });
    }
    return next();
  };
}
