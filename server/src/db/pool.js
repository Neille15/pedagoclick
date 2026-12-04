import { AsyncLocalStorage } from "node:async_hooks";
import { Pool } from "pg";

const readContext = new AsyncLocalStorage();

export function makePool(connectionString) {
  const database = new Pool({
    connectionString,
    connectionTimeoutMillis: 2500,
    max: 5,
  });
  database.on("error", (error) => {
    console.error("Idle database connection closed:", error.code ?? error.name);
  });
  return database;
}

export const primaryPool = makePool(process.env.PRIMARY_DATABASE_URL ?? process.env.DATABASE_URL);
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
