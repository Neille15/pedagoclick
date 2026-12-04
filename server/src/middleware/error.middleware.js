import { HttpError } from "../http.js";
import { isDatabaseUnavailable } from "../db/pool.js";

const CONFLICT_CONSTRAINTS = new Set([
  "pedagoclick_staffing_rule",
  "roster_participation_closed",
]);

export function handleApiError(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (isDatabaseUnavailable(error)) {
    return res.status(503).json({ error: "The database is temporarily unavailable." });
  }
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON." });
  if (error.type === "entity.too.large") return res.status(413).json({ error: "Request is too large." });
  if (error.code === "23514" && CONFLICT_CONSTRAINTS.has(error.constraint)) {
    return res.status(409).json({ error: error.message });
  }
  if (error.code === "23503") return res.status(400).json({ error: "A selected reference does not exist." });
  console.error("API request failed:", error.code ?? error.name);
  return res.status(500).json({ error: "Internal server error." });
}
