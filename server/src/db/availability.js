import { readFile } from "node:fs/promises";
import { makePool, primaryPool, withReadDatabase } from "./pool.js";

const backupUrl = process.env.BACKUP_DATABASE_URL;
const snapshotFile = process.env.BACKUP_SNAPSHOT_FILE;
let backup;
let activeDatabase;
let verifiedAt;
let failures = 0;
let successes = 0;
let degraded = false;
let probing = false;

async function probe() {
  if (probing) return;
  probing = true;
  try {
    try {
      await primaryPool.query({ text: "SELECT 1 FROM public.school_years LIMIT 1", query_timeout: 2500 });
      failures = 0;
      if (++successes >= 3) degraded = false;
    } catch {
      successes = 0;
      if (++failures >= 3) degraded = true;
    }
    try {
      const { database, refreshedAt } = JSON.parse(await readFile(snapshotFile, "utf8"));
      if (!/^pedagoclick_backup_[ab]$/.test(database) || !Number.isFinite(Date.parse(refreshedAt))) {
        throw new Error("Invalid backup snapshot metadata");
      }
      if (database !== activeDatabase) {
        const url = new URL(backupUrl);
        url.pathname = `/${database}`;
        const candidate = makePool(url.href);
        try {
          await candidate.query("SELECT 1 FROM public.school_years LIMIT 1");
        } catch (error) {
          await candidate.end();
          throw error;
        }
        const previous = backup;
        backup = candidate;
        activeDatabase = database;
        if (previous) void previous.end();
      }
      verifiedAt = refreshedAt;
    } catch {
      // Keep using the last verified local copy.
    }
  } finally {
    probing = false;
  }
}

if (backupUrl && snapshotFile) {
  void probe();
  setInterval(probe, 5000).unref();
}

export function usingBackup() {
  return Boolean(degraded && backup);
}

const readPaths = /^\/api\/(?:auth\/me$|my-classes(?:\/|$)|workspace$|analytics(?:\/|$)|advisory\/|students\/[^/]+\/report$)/;

export function routeBackupReads(req, res, next) {
  const eligible = (req.method === "GET" && readPaths.test(req.path)) ||
    (req.method === "POST" && req.path === "/api/grades/sync");
  if (!usingBackup() || !eligible) return next();
  const authorizationAge = Date.now() - Date.parse(verifiedAt);
  if (authorizationAge > 25 * 60 * 60 * 1000) {
    return res.status(503).json({ error: "The local copy is too old to verify school access." });
  }
  res.set("X-Pedagoclick-Backup-At", verifiedAt);
  req.backupRead = true;
  return withReadDatabase(backup, next);
}
