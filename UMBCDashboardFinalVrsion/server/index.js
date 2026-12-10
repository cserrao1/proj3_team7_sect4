// Starts the API: node server/index.js   (or: npm run server)
import http from "node:http";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { createApp } from "./app.js";
import { createRepo } from "./repo.js";
import { DEPARTMENTS, RESOURCES } from "./catalog.js";
import { seedCatalog } from "./seed.js";
import { sendVerificationEmail } from "./mailer.js";
import { publicAddress } from "./public-url.js";

try {
  process.loadEnvFile(); // reads .env if there is one
} catch {}

const env = process.env;
const flag = (value, fallback) => (value === undefined ? fallback : !/^(false|0|no|off)$/i.test(value));

const pool = mysql.createPool({
  host: env.DB_HOST || "localhost",
  port: Number(env.DB_PORT || 3306),
  user: env.DB_USER || "dashboard",
  password: env.DB_PASSWORD || "",
  database: env.DB_NAME || "dashboard",
  charset: "utf8mb4",
  waitForConnections: true,
  connectionLimit: 10,
});

const SETUP_HELP = `
Create the database and user once (as an admin user of MySQL/MariaDB), then put the same
details in .env (see .env.example):

  sudo mysql -e "CREATE DATABASE dashboard CHARACTER SET utf8mb4;
                 CREATE USER 'dashboard'@'localhost' IDENTIFIED BY 'choose-a-password';
                 GRANT ALL PRIVILEGES ON dashboard.* TO 'dashboard'@'localhost';"
`;

// Databases made by an older version have a documents table without the student columns.
// CREATE TABLE IF NOT EXISTS won't change an existing table, so add them here if missing.
async function addMissingColumns() {
  const [rows] = await pool.query(
    "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents'"
  );
  if (!rows.length) return; // no documents table yet; schema.sql will create it with the columns
  const have = new Set(rows.map((r) => r.name.toLowerCase()));
  if (!have.has("department")) await pool.query("ALTER TABLE documents ADD COLUMN department VARCHAR(120) NOT NULL DEFAULT 'General'");
  if (!have.has("student_name")) await pool.query("ALTER TABLE documents ADD COLUMN student_name VARCHAR(255) NULL");
  if (!have.has("student_code")) await pool.query("ALTER TABLE documents ADD COLUMN student_code CHAR(6) NULL");
  await pool.query("ALTER TABLE documents MODIFY COLUMN student_code CHAR(6) NULL");
  await pool.query("ALTER TABLE students MODIFY COLUMN code CHAR(6) NOT NULL");
}

// Accounts made before people were asked for a name and department don't have those columns.
async function addUserProfileColumns() {
  const [rows] = await pool.query(
    "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'"
  );
  if (!rows.length) return; // no users table yet; schema.sql will create it with the columns
  const have = new Set(rows.map((r) => r.name.toLowerCase()));
  if (!have.has("full_name")) await pool.query("ALTER TABLE users ADD COLUMN full_name VARCHAR(100) NULL");
  if (!have.has("department")) await pool.query("ALTER TABLE users ADD COLUMN department VARCHAR(255) NULL");
  // A sign-up that asked to be a department head waits here until an admin approves it.
  if (!have.has("requested_role")) await pool.query("ALTER TABLE users ADD COLUMN requested_role VARCHAR(32) NULL");
  // Email confirmation. Existing accounts get no email, so they keep logging in as before.
  for (const [column, type] of [
    ["email", "VARCHAR(191) NULL"],
    ["email_verified_at", "DATETIME NULL"],
    ["verify_token_hash", "CHAR(64) NULL"],
    ["verify_expires_at", "DATETIME NULL"],
    ["verify_sent_at", "DATETIME NULL"],
  ]) {
    if (!have.has(column)) await pool.query(`ALTER TABLE users ADD COLUMN ${column} ${type}`);
  }
  const [indexes] = await pool.query(
    "SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'"
  );
  const keys = new Set(indexes.map((r) => r.name));
  if (!keys.has("uq_users_email")) await pool.query("ALTER TABLE users ADD UNIQUE KEY uq_users_email (email)");
  if (!keys.has("idx_users_verify")) await pool.query("ALTER TABLE users ADD KEY idx_users_verify (verify_token_hash)");
}

// Roles were renamed: editor -> department head, viewer -> department worker. Widen the role column
// (the new names are longer) and move existing accounts over. Safe to run every time.
// (Leftover "guest" accounts are treated as department workers by server/app.js.)
async function migrateRoles() {
  const [cols] = await pool.query(
    "SELECT CHARACTER_MAXIMUM_LENGTH AS len FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'"
  );
  if (!cols.length) return; // no users table yet; schema.sql creates it with the new roles
  if (Number(cols[0].len) < 32) await pool.query("ALTER TABLE users MODIFY role VARCHAR(32) NOT NULL DEFAULT 'department_worker'");
  await pool.query("UPDATE users SET role = 'department_head' WHERE role = 'editor'");
  await pool.query("UPDATE users SET role = 'department_worker' WHERE role = 'viewer'");
}

// The resources table made by the previous version has no price column.
async function addResourcePrice() {
  const [rows] = await pool.query(
    "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'resources'"
  );
  if (rows.length && !rows.some((r) => r.name.toLowerCase() === "price")) {
    await pool.query("ALTER TABLE resources ADD COLUMN price DECIMAL(10,2) NOT NULL DEFAULT 0");
  }
}

// Departments and resources made by an earlier version have no active column (everything stays active).
async function addCatalogActive() {
  for (const table of ["departments", "resources"]) {
    const [rows] = await pool.query(
      "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]
    );
    if (rows.length && !rows.some((r) => r.name.toLowerCase() === "active")) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1`);
    }
  }
}

// The students table made by the previous version has no gpa column.
async function addStudentGpa() {
  const [rows] = await pool.query(
    "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students'"
  );
  if (rows.length && !rows.some((r) => r.name.toLowerCase() === "gpa")) {
    await pool.query("ALTER TABLE students ADD COLUMN gpa DECIMAL(3,2) NULL");
  }
}

// Every student gets a random GPA (2.00 to 4.00) once. New students get theirs when they're saved;
// this covers students that were saved before GPAs existed. A GPA that's already set is never changed.
async function assignMissingGpas() {
  await pool.query("UPDATE students SET gpa = ROUND(2 + RAND() * 2, 2) WHERE gpa IS NULL");
}

// Budgets used to be monthly only (period CHAR(7), a YYYY-MM check, one per department and month). Add
// period_type (existing rows become 'month', unchanged), widen period for quarter and academic-year codes,
// and swap the check and unique key for ones that know all three types. Safe to run every time.
const BUDGET_PERIOD_CHECK = `(period_type = 'month' AND period REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
    OR (period_type = 'quarter' AND period REGEXP '^AY[0-9]{4}-[0-9]{2}-Q[1-4]$')
    OR (period_type = 'year' AND period REGEXP '^AY[0-9]{4}-[0-9]{2}$')`;
async function migrateBudgets() {
  const info = (sql) => pool.query(sql).then(([rows]) => rows);
  const where = "TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'department_budgets'";
  const cols = await info(`SELECT COLUMN_NAME AS name, CHARACTER_MAXIMUM_LENGTH AS len FROM information_schema.COLUMNS WHERE ${where}`);
  if (!cols.length) return; // no budgets table yet; schema.sql creates the new one
  const col = (n) => cols.find((c) => c.name.toLowerCase() === n);
  if (!col("period_type")) await pool.query("ALTER TABLE department_budgets ADD COLUMN period_type VARCHAR(8) NOT NULL DEFAULT 'month' AFTER department");
  const checks = new Set((await info(`SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS WHERE ${where} AND CONSTRAINT_TYPE = 'CHECK'`)).map((r) => r.name));
  if (checks.has("chk_budget_period")) await pool.query("ALTER TABLE department_budgets DROP CONSTRAINT chk_budget_period");
  if (Number(col("period")?.len) < 12) await pool.query("ALTER TABLE department_budgets MODIFY period VARCHAR(12) NOT NULL");
  const keys = new Set((await info(`SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE ${where}`)).map((r) => r.name));
  if (!keys.has("uq_budget_dept_type_period")) await pool.query("ALTER TABLE department_budgets ADD UNIQUE KEY uq_budget_dept_type_period (department, period_type, period)");
  if (keys.has("uq_budget_department_period")) await pool.query("ALTER TABLE department_budgets DROP INDEX uq_budget_department_period");
  if (!checks.has("chk_budget_period_v2")) await pool.query(`ALTER TABLE department_budgets ADD CONSTRAINT chk_budget_period_v2 CHECK (${BUDGET_PERIOD_CHECK})`);
}

async function createTables() {
  await addMissingColumns();
  await migrateRoles();
  await addResourcePrice();
  await addCatalogActive();
  await addStudentGpa();
  await addUserProfileColumns();
  await migrateBudgets();
  const sql = fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  const statements = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) await pool.query(statement);
}

try {
  await createTables();
  await seedCatalog(pool, { departments: DEPARTMENTS, resources: RESOURCES });
  await assignMissingGpas();
} catch (err) {
  console.error(`\nCan't set up the database: ${err.code || ""} ${err.message}`);
  if (["ECONNREFUSED", "ER_ACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ENOTFOUND"].includes(err.code)) console.error(SETUP_HELP);
  process.exit(1);
}

// Email confirmation is on when both Gmail settings are filled in (see .env.example).
const gmailUser = (env.GMAIL_USER || "").trim();
const gmailAppPassword = (env.GMAIL_APP_PASSWORD || "").trim();
// The emailed link points at APP_URL or your running Cloudflare tunnel (see public-url.js).
async function emailLink(message) {
  const appUrl = await publicAddress(env.APP_URL);
  await sendVerificationEmail({ gmailUser, gmailAppPassword, appUrl, ...message });
  console.log(`Confirmation email sent; its link opens ${appUrl}`);
}
const sendVerification = gmailUser && gmailAppPassword ? emailLink : null;

const repo = createRepo(pool);
const app = createApp({
  repo,
  config: {
    // Only csv and xlsx are ever accepted; other names in ALLOWED_UPLOADS (an old .env may still list pdf
    // or json) are ignored by server/app.js.
    allowedUploads: (env.ALLOWED_UPLOADS || "csv,xlsx").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    cookieSecure: flag(env.COOKIE_SECURE, false),
    sendVerification,
  },
});

setInterval(() => repo.purgeSessions().catch(() => {}), 60 * 60 * 1000).unref(); // forget expired logins

const port = Number(env.API_PORT || 3001);
http.createServer(app).listen(port, "127.0.0.1", () => {
  console.log(`API ready on http://127.0.0.1:${port}  (database "${env.DB_NAME || "dashboard"}")`);
  console.log(sendVerification
    ? `Email confirmation: ON (sending from ${gmailUser})`
    : "Email confirmation: OFF (set GMAIL_USER and GMAIL_APP_PASSWORD in .env to turn it on)");
});
