import { AsyncLocalStorage } from "node:async_hooks";
import { Pool } from "pg";

const readContext = new AsyncLocalStorage();

export function makePool(connectionString, ssl) {
  const database = new Pool({
    connectionString,
    ssl,
    connectionTimeoutMillis: 2500,
    max: 5,
  });
  database.on("error", (error) => {
    console.error("Idle database connection closed:", error.code ?? error.name);
  });
  return database;
}

const primaryUrl = process.env.PRIMARY_DATABASE_URL ?? process.env.DATABASE_URL;
const primaryCa = process.env.DATABASE_CA_CERT;
let primarySsl;
if (primaryCa) {
  const url = new URL(primaryUrl);
  if (["ssl", "sslcert", "sslkey", "sslmode", "sslrootcert"].some((key) => url.searchParams.has(key))) {
    throw new Error("Remove SSL query parameters from the database URL when DATABASE_CA_CERT is set.");
  }
  primarySsl = { ca: primaryCa.replaceAll("\\n", "\n"), rejectUnauthorized: true };
}
export const primaryPool = makePool(primaryUrl, primarySsl);
export const pool = {
  query: (...args) => (readContext.getStore() ?? primaryPool).query(...args),
  connect: () => (readContext.getStore() ?? primaryPool).connect(),
  end: () => primaryPool.end(),
};

export function withReadDatabase(database, work) {
  return readContext.run(database, work);
}

const availabilityErrors = new Set([
  "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE",
  "08000", "08001", "08003", "08006", "08007", "57P01", "57P02", "57P03",
]);

export function isDatabaseUnavailable(error) {
  return availabilityErrors.has(error.code) || error.message === "timeout exceeded when trying to connect" ||
    /^Connection terminated(?: unexpectedly| due to connection timeout)?$/.test(error.message);
}
