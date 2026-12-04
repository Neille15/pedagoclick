import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HttpError } from "../http.js";

let database;

function openQueue() {
  const path = process.env.OFFLINE_QUEUE_FILE;
  if (!path) throw new HttpError(503, "The local grade queue is unavailable.");
  if (!database) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const mask = process.umask(0o077);
    try {
      database = new DatabaseSync(path);
      database.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS grade_queue (
          actor INTEGER NOT NULL,
          operation TEXT NOT NULL,
          payload TEXT NOT NULL,
          token_version INTEGER NOT NULL,
          failure TEXT,
          PRIMARY KEY (actor, operation)
        )
      `);
    } finally {
      process.umask(mask);
    }
  }
  return database;
}

export function queueGrade(actor, draft) {
  const queue = openQueue();
  const payload = JSON.stringify(draft);
  queue.prepare("INSERT OR IGNORE INTO grade_queue (actor,operation,payload,token_version) VALUES (?,?,?,?)")
    .run(actor.userId, draft.operationId, payload, actor.version);
  const existing = queue.prepare("SELECT payload,failure FROM grade_queue WHERE actor=? AND operation=?")
    .get(actor.userId, draft.operationId);
  if (existing.payload !== payload || existing.failure) {
    throw new HttpError(409, existing.failure ?? "This operation ID belongs to a different grade.");
  }
}

export function startGradeQueue(commit, usingBackup) {
  if (!process.env.OFFLINE_QUEUE_FILE) return;
  let running = false;
  setInterval(async () => {
    if (running || usingBackup()) return;
    running = true;
    try {
      const queue = openQueue();
      const batch = queue.prepare("SELECT * FROM grade_queue WHERE failure IS NULL ORDER BY rowid LIMIT 25").all();
      for (const row of batch) {
        try {
          await commit({ userId: row.actor, version: row.token_version }, JSON.parse(row.payload));
          queue.prepare("DELETE FROM grade_queue WHERE actor=? AND operation=?").run(row.actor, row.operation);
        } catch (error) {
          if (!(error instanceof HttpError)) break;
          queue.prepare("UPDATE grade_queue SET failure=? WHERE actor=? AND operation=?")
            .run(error.message, row.actor, row.operation);
        }
      }
    } catch (error) {
      console.error("Could not process the local grade queue:", error.code ?? error.name);
    } finally {
      running = false;
    }
  }, 5000).unref();
}
