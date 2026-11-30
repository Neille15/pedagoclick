import "dotenv/config";
import bcrypt from "bcrypt";
import { pool } from "../src/db/pool.js";

const password = process.env.TEST_LOGIN_PASSWORD;

if (!password || password.length < 12 || Buffer.byteLength(password) > 72) {
  throw new Error("Set a test password of at least 12 characters and at most 72 bytes.", );
}

const accounts = [
  ["test_admin", "Test Admin", "Admin", "Administrator"],
  ["test_adviser", "Test Adviser", "Adviser", "Class Adviser"],
  ["test_teacher", "Test Teacher", "SubjectTeacher", "Subject Teacher"],
];

try {
  const { rows } = await pool.query("SELECT current_database() AS name");

  if (rows[0].name !== "pedagoclick_test") {
    throw new Error("This script only runs on pedagoclick_test.");
  }

  for (const [username, fullName, role, jobTitle] of accounts) {
    const hash = await bcrypt.hash(password, 10);

    await pool.query(
      `INSERT INTO public.users
         (username, password_hash, full_name, user_role, job_title, account_status)
       VALUES ($1, $2, $3, $4, $5, 'Active')
       ON CONFLICT (username) DO NOTHING`,
      [username, hash, fullName, role, jobTitle],
    );
  }

  console.log("Test accounts are ready.");
} finally {
  await pool.end();
}
