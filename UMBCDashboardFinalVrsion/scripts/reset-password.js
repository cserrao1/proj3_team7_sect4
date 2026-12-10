// Resets an account's password from the command line:  npm run reset-password -- <username>
// Reads the database settings from .env (never printed), shows only the username and role, asks
// you to type "yes", then asks for the new password twice with hidden input. It saves it with the
// same hashing the login uses and logs that user out everywhere. No password or hash is ever printed.
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import mysql from "mysql2/promise";
import { hashPassword } from "../server/auth.js";

const MIN = 8; // the same limits as sign-up
const MAX = 200;

const username = (process.argv[2] || "").trim();
if (!username) {
  console.error("Usage: npm run reset-password -- <username>");
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.error("Run this in a terminal: the new password is typed with hidden input.");
  process.exit(1);
}

// Reads one line without echoing what is typed. Enter finishes, Backspace deletes, Ctrl+C quits.
function askHidden(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") { // Ctrl+C
          stdin.setRawMode(false);
          process.stdout.write("\nCancelled. Nothing was changed.\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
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
  const [[row]] = await db.query("SELECT id, username, role FROM users WHERE username_key = ?", [key]);
  if (!row) {
    console.error(`No account named "${username}".`);
    process.exitCode = 1;
  } else {
    console.log("Account:");
    console.log(`  username: ${row.username}`);
    console.log(`  role:     ${row.role}`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question(`Reset ${row.username}'s password and log them out everywhere? Type yes to continue: `)).trim();
    rl.close();
    if (answer !== "yes") {
      console.log("Cancelled. Nothing was changed.");
    } else {
      let password = "";
      for (;;) {
        password = await askHidden(`New password (at least ${MIN} characters): `);
        if (password.length < MIN) { console.log(`Too short: use at least ${MIN} characters.`); continue; }
        if (password.length > MAX) { console.log("That password is too long."); continue; }
        const again = await askHidden("Type it again: ");
        if (again !== password) { console.log("Those didn't match. Try again."); continue; }
        break;
      }
      const hash = await hashPassword(password); // the same scrypt hashing as the login
      password = "";
      await db.beginTransaction();
      try {
        const [u] = await db.query("UPDATE users SET password_hash = ? WHERE id = ?", [hash, row.id]);
        if (u.affectedRows !== 1) throw new Error("the account changed while this was running");
        const [s] = await db.query("DELETE FROM sessions WHERE user_id = ?", [row.id]);
        await db.commit();
        await logActivity("password.reset", `command line: reset the password for ${row.username}; ended ${s.affectedRows} session${s.affectedRows === 1 ? "" : "s"}`);
        console.log(`Password changed for ${row.username}. Logged out of ${s.affectedRows} session${s.affectedRows === 1 ? "" : "s"}.`);
      } catch (err) {
        await db.rollback();
        console.error(`Nothing was changed (${err.code ? `database error ${err.code}` : err.message}).`); // never the SQL values
        process.exitCode = 1;
      }
    }
  }
} finally {
  await db.end();
}
