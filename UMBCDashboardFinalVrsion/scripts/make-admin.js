// Makes an existing account an admin and clears its department:  npm run make-admin -- <username>
// Reads the database settings from .env (never printed), shows the account, and only changes it
// after you type "yes".
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import mysql from "mysql2/promise";

const username = (process.argv[2] || "").trim();
if (!username) {
  console.error("Usage: npm run make-admin -- <username>");
  process.exit(1);
}

try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  // no .env: fall back to the same defaults as the server
}
const env = process.env;
let db;
try {
  db = await mysql.createConnection({
    host: env.DB_HOST || "localhost",
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || "dashboard",
    password: env.DB_PASSWORD || "",
    database: env.DB_NAME || "dashboard",
    charset: "utf8mb4",
  });
} catch (err) {
  console.error(`Can't connect to the database (${err.code || "error"}). Check the DB_ settings in .env.`);
  process.exit(1);
}

// Adds a line to the activity log, if the server has created it yet. Never includes a password.
async function logActivity(action, detail) {
  try {
    const [t] = await db.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_log'");
    if (t.length) await db.query("INSERT INTO audit_log (user_id, action, detail, created_at) VALUES (NULL, ?, ?, ?)", [action, detail, new Date()]);
  } catch {
    // the change itself already succeeded; a missing log line isn't worth failing over
  }
}

try {
  const key = username.toLowerCase().slice(0, 64); // same as the server's username_key
  const [[row]] = await db.query("SELECT username, role, full_name, department FROM users WHERE username_key = ?", [key]);
  if (!row) {
    console.error(`No account named "${username}".`);
    process.exitCode = 1;
  } else {
    console.log("Account to change:");
    console.log(`  username:   ${row.username}`);
    console.log(`  name:       ${row.full_name || "—"}`);
    console.log(`  role:       ${row.role}`);
    console.log(`  department: ${row.department || "—"}`);
    if (row.role === "admin" && !row.department) {
      console.log("It is already an admin with no department. Nothing to do.");
    } else {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question(`Make ${row.username} an admin and clear their department? Type yes to continue: `)).trim();
      rl.close();
      if (answer !== "yes") {
        console.log("Cancelled. Nothing was changed.");
      } else {
        // requested_role only exists once the server has run its startup migration.
        const [cols] = await db.query(
          "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'requested_role'"
        );
        const sql = cols.length
          ? "UPDATE users SET role = 'admin', department = NULL, requested_role = NULL WHERE username_key = ?"
          : "UPDATE users SET role = 'admin', department = NULL WHERE username_key = ?";
        const [r] = await db.query(sql, [key]);
        if (r.affectedRows === 1) await logActivity("user.role", `command line: made ${row.username} an admin (was ${row.role}${row.department ? `, ${row.department}` : ""})`);
        console.log(r.affectedRows === 1 ? `${row.username} is now an admin. They see the change on their next action.` : "No row was changed.");
      }
    }
  }
} finally {
  await db.end();
}
