import { execFileSync, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import pg from "pg";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const schemas = ["public", "academic", "staging", "warehouse"];
const directory = resolve(root, ".database-local/cloud");
const ident = (name) => `"${name.replaceAll('"', '""')}"`;
const [action, confirmation, snapshotDirectory] = process.argv.slice(2);

process.umask(0o077);
loadEnvFile(resolve(root, "server/.env"));
const privateConfig = resolve(root, "server/.env.supabase");
try {
  const settings = await stat(privateConfig);
  if (settings.mode & 0o077) throw new Error("Set server/.env.supabase to mode 0600 before using it.");
  loadEnvFile(privateConfig);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function connection(key, { local } = {}) {
  if (!process.env[key]) throw new Error(`Configure ${key} in the private connection settings.`);
  const url = new URL(process.env[key]);
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (local !== undefined && local !== isLocal) throw new Error(`Unexpected host for ${key}.`);
  if (!isLocal && process.env.SUPABASE_CA_FILE) {
    if (!url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "verify-full");
    if (!url.searchParams.has("sslrootcert")) url.searchParams.set("sslrootcert", resolve(root, process.env.SUPABASE_CA_FILE));
  }
  if (!isLocal && url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error(`Set sslmode=verify-full and configure the trusted certificate for ${key}.`);
  }
  return url;
}

function command(name, args, env, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(name, args, { env, stdio: "inherit", ...options });
    child.on("error", fail);
    child.on("close", (code) => code === 0 ? done() : fail(new Error(`${name} failed (${code})`)));
  });
}

function pgEnv(url) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PG")));
  // Database connection credentials stay out of command arguments and error output.
  const sockets = url.searchParams.get("host");
  return {
    ...env,
    PGHOST: sockets ?? url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get("sslmode") ?? "prefer",
    ...(url.searchParams.has("sslrootcert") ? { PGSSLROOTCERT: url.searchParams.get("sslrootcert") } : {}),
    PGCONNECT_TIMEOUT: "20",
  };
}

async function query(url, task) {
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    return await task(db);
  } finally {
    await db.end();
  }
}

async function inventory(db, fingerprint = false) {
  const { rows: tables } = await db.query(
    `SELECT schemaname,tablename FROM pg_tables WHERE schemaname=ANY($1) ORDER BY 1,2`, [schemas],
  );
  const counts = {};
  for (const { schemaname, tablename } of tables) {
    const key = `${schemaname}.${tablename}`;
    const digest = fingerprint ? `,md5(coalesce(string_agg(hash,'' ORDER BY hash COLLATE "C"),'')) AS hash` : "";
    const records = `${ident(schemaname)}.${ident(tablename)}`;
    const input = fingerprint ? `(SELECT md5(to_jsonb(t)::text) AS hash FROM ${records} t) records` : records;
    const { rows: [row] } = await db.query(`SELECT count(*) AS count${digest} FROM ${input}`);
    counts[key] = fingerprint ? row : row.count;
  }
  return counts;
}

async function snapshot(source, folder, { fingerprint = false, whileFrozen } = {}) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return query(source, async (db) => {
    await db.query(whileFrozen ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if (whileFrozen) {
      await db.query("SET LOCAL lock_timeout='5s'");
      const { rows } = await db.query(
        "SELECT schemaname,tablename FROM pg_tables WHERE schemaname=ANY($1) ORDER BY 1,2", [schemas],
      );
      await db.query(`LOCK TABLE ${rows.map((row) => `${ident(row.schemaname)}.${ident(row.tablename)}`).join(", ")} IN SHARE MODE`);
    }
    const { rows: [metadata] } = await db.query(
      "SELECT pg_export_snapshot() AS snapshot, clock_timestamp() AS timestamp, current_setting('server_version_num')::int AS version",
    );
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    const counts = await inventory(db, fingerprint);
    if (!counts["public.students"] || !counts["public.student_scores"]) {
      throw new Error("The source does not contain the Pedagoclick school database.");
    }
    const archive = resolve(folder, "pedagoclick.dump");
    await command("pg_dump", ["-Fc", "-w", "--no-owner", "--no-acl", "--quote-all-identifiers", "--snapshot", metadata.snapshot, ...schemas.flatMap((s) => ["-n", s]), "-f", archive], pgEnv(source));
    const dump = await readFile(archive);
    const contents = execFileSync("pg_restore", ["--list", archive], { encoding: "utf8" });
    const list = resolve(folder, "restore.list");
    await writeFile(list, contents.split("\n").filter((line) => !/ SCHEMA - public /.test(line)).join("\n"));
    const manifest = {
      refreshedAt: metadata.timestamp, version: metadata.version,
      sha256: createHash("sha256").update(dump).digest("hex"), counts,
    };
    await writeFile(resolve(folder, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    const saved = { archive, list, manifest };
    if (whileFrozen) await whileFrozen(saved);
    await db.query("COMMIT");
    return saved;
  });
}

async function restore(target, backup, statementsFile) {
  const version = await query(target, async (db) =>
    (await db.query("SHOW server_version_num")).rows[0].server_version_num);
  if (Math.floor(Number(version) / 10000) < Math.floor(backup.manifest.version / 10000)) {
    throw new Error("The destination PostgreSQL major version is older than the source.");
  }
  const sqlFolder = await mkdtemp(resolve(directory, "restore-"));
  try {
    const files = [];
    for (const section of ["pre-data", "data", "post-data"]) {
      const location = resolve(sqlFolder, `${section}.sql`);
      await command("pg_restore", [
        "--no-owner", "--no-acl", "--exit-on-error", `--section=${section}`,
        "-L", backup.list, "-f", location, backup.archive,
      ], pgEnv(target));
      if (section === "pre-data") {
        const schema = await readFile(location, "utf8");
        // Supabase emits its internal column version option in dumps.
        // Strip only this reloption before restoring to community PostgreSQL.
        const providerMetadata = /^ALTER TABLE ONLY "(?:[^"]|"")+"\."(?:[^"]|"")+" ALTER COLUMN "(?:[^"]|"")+" SET \(pg_attver=\d+\);\r?$/m;
        await writeFile(location, schema.split("\n").filter((line) => !providerMetadata.test(line)).join("\n"));
      }
      files.push(location);
    }
    await command("psql", [
      "-X", "-w", "-1", "-v", "ON_ERROR_STOP=1", ...files.flatMap((file) => ["-f", file]),
      ...(statementsFile ? ["-f", statementsFile] : []),
    ], pgEnv(target));
  } finally {
    for (const file of ["pre-data.sql", "data.sql", "post-data.sql"]) {
      await rm(resolve(sqlFolder, file), { force: true });
    }
    await rm(sqlFolder, { recursive: true });
  }
  const restored = await query(target, inventory);
  for (const [table, count] of Object.entries(backup.manifest.counts)) {
    if (restored[table] !== count) throw new Error(`Restore count differs for ${table}.`);
  }
}

function scramVerifier(password) {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const stored = createHash("sha256").update(createHmac("sha256", salted).update("Client Key").digest()).digest("base64");
  const server = createHmac("sha256", salted).update("Server Key").digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${server}`;
}

async function rehearsalImport(cloud, saved, folder) {
  const pre = resolve(folder, "before-restore.sql");
  const checks = resolve(folder, "after-restore.sql");
  const rendered = resolve(folder, "restore.sql");
  const verifyExpected = Object.entries(saved.manifest.counts).map(([name, row]) => {
    const [schema, table] = name.split(".");
    return `
      SELECT count(*),md5(coalesce(string_agg(hash,'' ORDER BY hash COLLATE "C"),''))
        INTO row_count,fingerprint
      FROM (SELECT md5(to_jsonb(t)::text) AS hash FROM ${ident(schema)}.${ident(table)} t) rows;
      IF row_count <> ${row.count} OR fingerprint IS DISTINCT FROM '${row.hash}'
      THEN RAISE EXCEPTION 'Data verification failed for %', '${schema}.${table}'; END IF;`;
  }).join("\n");
  const passwords = Object.fromEntries(["pc_cloud_api", "pc_cloud_etl"].map((role) => [role, randomBytes(32).toString("hex")]));
  await writeFile(checks, `
    SET LOCAL TIME ZONE 'UTC';
    DO $verify$ DECLARE row_count bigint; fingerprint text; BEGIN
    ${verifyExpected}
      IF has_table_privilege('anon','public.students','SELECT') OR
         has_table_privilege('authenticated','public.student_scores','SELECT') OR
         has_table_privilege('service_role','public.users','SELECT')
      THEN RAISE EXCEPTION 'Unexpected direct Data API access'; END IF;
    END $verify$;
  `);
  const prepare = `
    BEGIN;
    SET LOCAL lock_timeout='5s';
    SELECT pg_advisory_xact_lock(6059285);
    DO $guard$ BEGIN
      IF EXISTS (SELECT FROM pg_namespace WHERE nspname IN ('academic','staging','warehouse')) OR
         EXISTS (SELECT FROM pg_tables WHERE schemaname='public') OR
         EXISTS (SELECT FROM pg_roles WHERE rolname IN ('pc_cloud_api','pc_cloud_etl'))
      THEN RAISE EXCEPTION 'Application objects or runtime roles already exist on the target'; END IF;
    END $guard$;
    ${Object.entries(passwords).map(([role, password]) => `CREATE ROLE ${ident(role)} LOGIN PASSWORD '${scramVerifier(password)}';`).join("\n")}
  `;
  const access = resolve(root, "server/scripts/database/cloud-permissions.sql");
  await writeFile(pre, prepare);
  try {
    await command("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "-L", saved.list, "-f", rendered, saved.archive], pgEnv(cloud));
    const restoreArgs = ["-X", "-w", "-q", "-v", "ON_ERROR_STOP=1", "-f", pre, "-f", rendered,
      "-f", access, "-f", checks];
    await command("psql", [...restoreArgs, "-c", "ROLLBACK"], pgEnv(cloud));
    console.log("Rolled-back target rehearsal passed schema, permissions, and every table fingerprint.");
    await command("psql", [...restoreArgs, "-c", "COMMIT"], pgEnv(cloud));
    const runtime = Object.fromEntries(Object.entries(passwords).map(([role, password]) => {
      const url = new URL(cloud);
      const tenant = cloud.hostname.endsWith("pooler.supabase.com") ? cloud.username.slice(cloud.username.indexOf(".")) : "";
      url.username = role + tenant;
      url.password = password;
      return [role, url.href];
    }));
    const credentials = resolve(folder, "runtime.env");
    await writeFile(credentials, `CLOUD_API_DATABASE_URL=${JSON.stringify(runtime.pc_cloud_api)}\nCLOUD_ETL_DATABASE_URL=${JSON.stringify(runtime.pc_cloud_etl)}\n`,
      { flag: "wx", mode: 0o600 });
    console.log(`Imported and verified ${Object.keys(saved.manifest.counts).length} application tables. Private cutover artifacts: ${folder}`);
  } finally {
    await rm(rendered, { force: true });
    await rm(pre, { force: true });
  }
}

async function backup(target, source, savedSnapshot) {
  return query(target, async (admin) => {
    const { rows: [job] } = await admin.query("SELECT pg_try_advisory_lock(6059284) AS locked");
    if (!job.locked) throw new Error("Another backup refresh is running.");
    return refreshInactiveBackup(admin, target, source, savedSnapshot);
  });
}

async function refreshInactiveBackup(db, target, source, savedSnapshot) {
  const activeFile = resolve(directory, "active.json");
  let active;
  try {
    active = JSON.parse(await readFile(activeFile, "utf8"));
    if (!/^pedagoclick_backup_[ab]$/.test(active.database)) throw new Error("Invalid active backup metadata.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const database = active?.database === "pedagoclick_backup_a" ? "pedagoclick_backup_b" : "pedagoclick_backup_a";
  const folder = await mkdtemp(resolve(directory, "snapshot-"));
  const saved = savedSnapshot ?? await snapshot(source, folder);
  const reader = connection("BACKUP_DATABASE_URL", { local: true });
  if (reader.host !== target.host || !/^pc_backup_reader$/.test(reader.username)) {
    throw new Error("Use the dedicated local pc_backup_reader on the backup cluster.");
  }
  const name = ident(database);
  const { rows: [existing] } = await db.query(
    "SELECT shobj_description(oid,'pg_database') AS label FROM pg_database WHERE datname=$1", [database],
  );
  if (existing) {
    if (existing.label !== "Pedagoclick managed local snapshot") throw new Error("Refusing to replace an unmanaged database.");
    await db.query(`DROP DATABASE ${name} WITH (FORCE)`);
  }
  await db.query(`CREATE DATABASE ${name}`);
  await db.query(`COMMENT ON DATABASE ${name} IS 'Pedagoclick managed local snapshot'`);
  const destination = new URL(target);
  destination.pathname = `/${database}`;
  const grants = resolve(folder, "reader.sql");
  await writeFile(grants, `
    REVOKE CONNECT, TEMPORARY ON DATABASE ${name} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${name} TO pc_backup_reader;
    ALTER DATABASE ${name} SET default_transaction_read_only=on;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public,academic,staging,warehouse FROM PUBLIC;
    GRANT USAGE ON SCHEMA public,academic,warehouse TO pc_backup_reader;
    GRANT SELECT ON ALL TABLES IN SCHEMA public,academic,warehouse TO pc_backup_reader;
    REVOKE SELECT ON public.users FROM pc_backup_reader;
    GRANT SELECT(user_id,username,full_name,user_role,account_status,token_version,job_title)
      ON public.users TO pc_backup_reader;
    GRANT EXECUTE ON FUNCTION academic.participation_closed(integer),academic.transmute_2015(numeric) TO pc_backup_reader;
  `);
  await restore(destination, saved, grants);
  reader.pathname = `/${database}`;
  await query(reader, async (client) => {
    await client.query("SELECT 1 FROM public.school_years LIMIT 1");
    const { rows: [access] } = await client.query(`
      SELECT current_setting('transaction_read_only')='on' AS readonly,
             has_table_privilege(current_user,'public.student_scores','INSERT,UPDATE,DELETE') AS writable
    `);
    if (!access.readonly || access.writable) throw new Error("The backup reader can write.");
  });
  const pending = resolve(folder, "active.json");
  await writeFile(pending, JSON.stringify({ database, refreshedAt: saved.manifest.refreshedAt }) + "\n");
  await rename(pending, activeFile);
  console.log(`Verified backup ${database} published at ${saved.manifest.refreshedAt.toISOString()}.`);
}

async function prepareLocal() {
  const source = connection("DATABASE_URL", { local: true });
  if (source.pathname !== "/pedagoclick_test") throw new Error("Expected the main localhost school database.");
  const admin = new URL(source);
  admin.pathname = "/postgres";
  const reader = new URL(admin);
  reader.username = "pc_backup_reader";
  const existingReader = process.env.BACKUP_DATABASE_URL;
  if (!existingReader) {
    reader.password = randomBytes(32).toString("hex");
    await query(admin, async (db) => {
      if ((await db.query("SELECT FROM pg_roles WHERE rolname='pc_backup_reader'")).rowCount) {
        throw new Error("The local reader already exists. Supply its private connection before continuing.");
      }
      await db.query(`CREATE ROLE pc_backup_reader LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION
        PASSWORD '${reader.password}'`);
    });
    process.env.BACKUP_DATABASE_URL = reader.href;
    const path = resolve(root, "server/.env");
    const contents = await readFile(path, "utf8");
    const settings = {
      BACKUP_DATABASE_URL: reader.href,
      BACKUP_SNAPSHOT_FILE: resolve(directory, "active.json"),
      OFFLINE_QUEUE_FILE: resolve(root, ".database-local/offline/grades.sqlite"),
      STATIC_CLIENT_DIR: resolve(root, "client/dist"),
    };
    const additions = Object.entries(settings).filter(([key]) => !process.env[key] || key === "BACKUP_DATABASE_URL")
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`);
    const temporary = resolve(root, "server/.env.local-setup");
    await writeFile(temporary, contents.trimEnd() + "\n" + additions.join("\n") + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  }
  await backup(admin, source);
}

async function loadCloudSnapshot(cloud, location) {
  const folder = resolve(root, location);
  if (!folder.startsWith(directory + "/") || !/^snapshot-[a-zA-Z0-9]+$/.test(folder.slice(directory.length + 1)) ||
      ((await stat(folder)).mode & 0o077)) throw new Error("Expected a private cloud snapshot directory.");
  const manifest = JSON.parse(await readFile(resolve(folder, "manifest.json"), "utf8"));
  const archive = resolve(folder, "pedagoclick.dump");
  manifest.refreshedAt = new Date(manifest.refreshedAt);
  if (!Number.isFinite(+manifest.refreshedAt) || Date.now() - +manifest.refreshedAt > 3600000 ||
      createHash("sha256").update(await readFile(archive)).digest("hex") !== manifest.sha256) {
    throw new Error("The saved snapshot is stale or did not pass checksum verification.");
  }
  await query(cloud, async (db) => {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [version] } = await db.query("SELECT current_setting('server_version_num')::int AS number");
    if (version.number !== manifest.version || JSON.stringify(await inventory(db)) !== JSON.stringify(manifest.counts)) {
      throw new Error("The saved snapshot does not match the current cloud inventory.");
    }
    await db.query("COMMIT");
  });
  return { archive, list: resolve(folder, "restore.list"), manifest };
}

async function activateCloud(runtimeLocation, savedDirectory) {
  const runtimeFile = resolve(root, runtimeLocation);
  if (!/^import-[a-zA-Z0-9]+\/runtime\.env$/.test(runtimeFile.slice(directory.length + 1)) ||
      !runtimeFile.startsWith(directory + "/") || ((await stat(runtimeFile)).mode & 0o077)) {
    throw new Error("Use the owner-only runtime.env created by the verified import.");
  }
  loadEnvFile(runtimeFile);
  const cloud = connection("SUPABASE_DATABASE_URL", { local: false });
  const runtime = connection("CLOUD_API_DATABASE_URL", { local: false });
  const etl = connection("CLOUD_ETL_DATABASE_URL", { local: false });
  for (const url of [runtime, etl]) {
    if (url.host !== cloud.host || url.pathname !== cloud.pathname) throw new Error("The cloud roles use a different endpoint.");
  }
  await query(runtime, async (db) => {
    await db.query("SELECT 1 FROM public.school_years LIMIT 1");
    await db.query("SELECT 1 FROM academic.grade_entry_receipts LIMIT 1");
  });
  await query(etl, async (db) => {
    const { rows: [row] } = await db.query("SELECT has_function_privilege(current_user,'staging.refresh()','EXECUTE') AS permitted");
    if (!row.permitted) throw new Error("The ETL login cannot refresh the warehouse.");
  });
  const local = connection("DATABASE_URL", { local: true });
  local.pathname = "/postgres";
  const saved = savedDirectory ? await loadCloudSnapshot(cloud, savedDirectory) : undefined;
  await backup(local, cloud, saved);
  const path = resolve(root, "server/.env");
  const settings = await readFile(path, "utf8");
  const keys = ["PRIMARY_DATABASE_URL", "CLOUD_ETL_DATABASE_URL", "LOCAL_BACKUP_ADMIN_URL"];
  const previous = settings.split("\n").filter((line) => !keys.some((key) => line.startsWith(key + "="))).join("\n").trimEnd();
  const additions = [
    `PRIMARY_DATABASE_URL=${JSON.stringify(runtime.href)}`,
    `CLOUD_ETL_DATABASE_URL=${JSON.stringify(etl.href)}`,
    `LOCAL_BACKUP_ADMIN_URL=${JSON.stringify(local.href)}`,
  ];
  const next = resolve(root, "server/.env.cloud-cutover");
  await writeFile(next, previous + "\n" + additions.join("\n") + "\n", { flag: "wx", mode: 0o600 });
  await rename(next, path);
  await writeFile(resolve(directory, "primary-active"), new Date().toISOString() + "\n");
  console.log("Configured the verified Supabase runtime as the API primary and activated its local snapshot.");
}

async function main() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  if (action === "activate-cloud" && confirmation) {
    await activateCloud(confirmation, snapshotDirectory);
    return;
  }
  if (action === "prepare-local") {
    await prepareLocal();
    return;
  }
  if (action === "refresh-cloud-warehouse") {
    const etl = connection("CLOUD_ETL_DATABASE_URL", { local: false });
    await query(etl, async (db) => {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await db.query("CALL staging.refresh()");
      await db.query("COMMIT");
    });
    console.log("Supabase warehouse refresh committed.");
    return;
  }
  if (action === "refresh-local") {
    const target = connection("LOCAL_BACKUP_ADMIN_URL", { local: true });
    if (target.pathname !== "/postgres") throw new Error("The backup admin connection must use the local maintenance database.");
    const source = connection("SUPABASE_DATABASE_URL", { local: false });
    await backup(target, source);
    return;
  }
  if (action === "import-cloud" && confirmation === "--source-frozen") {
    const source = connection("DATABASE_URL", { local: true });
    const cloud = connection("SUPABASE_DATABASE_URL", { local: false });
    if (source.pathname !== "/pedagoclick_test") throw new Error("Expected the local school source database.");
    await query(cloud, async (db) => {
      const version = Number((await db.query("SHOW server_version_num")).rows[0].server_version_num);
      if (version < 170000) throw new Error("This compatibility procedure requires PostgreSQL 17 or newer.");
      const { rows: [check] } = await db.query(`
        SELECT pg_database_size(current_database()) AS bytes,
               EXISTS(SELECT FROM pg_namespace WHERE nspname IN ('academic','staging','warehouse')) AS has_application
      `);
      if (check.has_application || Object.keys(await inventory(db)).length) {
        throw new Error("The target is not an empty Pedagoclick project. Import was skipped.");
      }
      const sourceBytes = await query(source, async (db) =>
        (await db.query("SELECT pg_database_size(current_database()) AS bytes")).rows[0].bytes);
      if (Number(sourceBytes) + Number(check.bytes) >= 400_000_000) {
        throw new Error("The projected database size exceeds the 400 MB review threshold.");
      }
    });
    const folder = await mkdtemp(resolve(directory, "import-"));
    await snapshot(source, folder, {
      fingerprint: true,
      whileFrozen: (saved) => rehearsalImport(cloud, saved, folder),
    });
    return;
  }
  if (action === "inspect") {
    const cloud = connection("SUPABASE_DATABASE_URL", { local: false });
    await query(cloud, async (db) => {
      const { rows: [row] } = await db.query("SELECT current_setting('server_version') AS version,pg_database_size(current_database()) AS bytes");
      console.log(JSON.stringify({ ...row, tables: Object.keys(await inventory(db)) }));
    });
    return;
  }
  if (action === "backup-source") {
    const source = connection("DATABASE_URL", { local: true });
    if (source.pathname !== "/pedagoclick_test") throw new Error("Expected the local school source database.");
    const folder = await mkdtemp(resolve(directory, "source-"));
    const saved = await snapshot(source, folder);
    console.log(`Verified archive list and checksum for ${Object.keys(saved.manifest.counts).length} application tables in ${folder}.`);
    return;
  }
  throw new Error(`Use prepare-local, activate-cloud <runtime.env>, inspect, backup-source, import-cloud --source-frozen, refresh-cloud-warehouse, or refresh-local (received ${confirmation ? "extra arguments" : "an unknown operation"}).`);
}

try {
  await main();
} catch (error) {
  console.error(error.code ? `Database transfer failed (${error.code}). Check the private connection settings and server logs.` : error.message);
  process.exitCode = 1;
}
