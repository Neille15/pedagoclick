import { pool } from "./pool.js";

export async function transaction(work) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    // A failed rollback destroys the connection instead of returning it to the pool.
    client.release(discard);
  }
}
