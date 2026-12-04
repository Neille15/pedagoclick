import { Pool } from "pg";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 2500,
});

pool.on("error", (error) => {
  console.error("Idle database connection closed:", error.code ?? error.name);
});

const availabilityErrors = new Set([
  "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE",
  "08000", "08001", "08003", "08006", "08007", "57P01", "57P02", "57P03",
]);

export function isDatabaseUnavailable(error) {
  return availabilityErrors.has(error.code) || error.message === "timeout exceeded when trying to connect" ||
    /^Connection terminated(?: unexpectedly| due to connection timeout)?$/.test(error.message);
}
