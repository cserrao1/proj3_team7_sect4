// Database tests: the real SQL in server/repo.js against a TEST database. Not part of npm test, because
// it needs MySQL/MariaDB. Run with:  TEST_DB_NAME=dashboard_test npm run test:db
// It uses the DB_HOST / DB_PORT / DB_USER / DB_PASSWORD settings from .env (never printed), refuses any
// database whose name doesn't end in "_test", and removes everything it adds.
//   1. Department filters: listDocuments, listStudents and listStudentDocuments with and without a department.
//   3. addManualEntry under load: simultaneous entries to one department, with no manual-entry document yet
//      and with one already there, both with normal commits and with every COMMIT delayed (a slow disk or busy
//      server). Every entry must succeed, with one document, no gaps or repeats in the row numbers.
//      REPO_PATH=<path to another repo.js> runs the same checks against that file (e.g. an older copy).
//   4. Resource costs: setResourcePrice returns the old price and saves the new one; seedCatalog on a database
//      that is already seeded changes nothing, even with different values in the lists it is given.
//   5. Budgets by period: the migrated table (period_type, new check and unique key), month / quarter / year
//      budgets saved side by side, and the database itself refusing a code that doesn't match its type.
//   6. Catalog: add, rename (alias kept; documents, accounts and budgets moved in one transaction; clashes
//      refused; renaming back), deactivate / reactivate.
//   7. Fresh install: every statement in server/schema.sql runs on empty tables (made with a zz_fresh_ prefix
//      inside the test database, then dropped), and the new columns and tables are there.
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { formatTable } from "../server/format.js";

const root = fileURLToPath(new URL("..", import.meta.url));
try { process.loadEnvFile(`${root}.env`); } catch {}
const env = process.env;
const DB = env.TEST_DB_NAME || "";
if (!/_test$/.test(DB)) {
  console.error('Set TEST_DB_NAME to a test database whose name ends in "_test", e.g. TEST_DB_NAME=dashboard_test npm run test:db');
  process.exit(1);
}
const repoPath = env.REPO_PATH ? new URL(`file://${env.REPO_PATH}`).href : new URL("../server/repo.js", import.meta.url).href;
const { createRepo } = await import(repoPath);

const pool = mysql.createPool({
  host: env.DB_HOST || "localhost", port: Number(env.DB_PORT || 3306), user: env.DB_USER || "dashboard",
  password: env.DB_PASSWORD || "", database: DB, charset: "utf8mb4", connectionLimit: 10,
});
const [[{ db }]] = await pool.query("SELECT DATABASE() AS db");
const [[{ tables }]] = await pool.query("SELECT COUNT(*) AS tables FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('documents','students','doc_cells')");
if (db !== DB || !/_test$/.test(db) || Number(tables) !== 3) {
  console.error(`Not running: connected to "${db}", which isn't a set-up test database (start the API on it once first).`);
  process.exit(1);
}
console.log(`database: ${db}${env.REPO_PATH ? `   repo: ${env.REPO_PATH}` : ""}`);

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`}`);
}

const run = `${Date.now() % 1e6}`; // makes this run's names unique
// Anything a crashed earlier run left behind.
await pool.query("DELETE FROM documents WHERE name LIKE 'dbtest-%'");
await pool.query("DELETE FROM students WHERE name LIKE 'DbTest %'");
const repo = createRepo(pool);
const madeDocs = [];
const studentKeys = [];

// ---------- 1. department filters (real SQL) ----------
// Department 1 gets students X and Z, Department 2 gets Y and Z.
const students = { X: [`DbTest X ${run}`, "DX0001"], Y: [`DbTest Y ${run}`, "DY0002"], Z: [`DbTest Z ${run}`, "DZ0003"] };
for (const s of Object.values(students)) studentKeys.push([s[0].toLowerCase(), s[1]]);
async function addDoc(department, who) {
  const rows = who.map((k) => [students[k][0], students[k][1], "Resource 1", department, "2026-11-20"]);
  const doc = {
    name: `dbtest-${run}-${department}.csv`, type: "csv", size: 1, scan: null, warnings: [], raw: [], department,
    students: who.map((k) => ({ name: students[k][0], code: students[k][1] })),
    tables: [formatTable({ title: "Sheet1", columns: ["Student Name", "Student Code", "Resource", "Department", "Date"], rows })],
  };
  const id = await repo.insertDocument(doc, null);
  madeDocs.push(id);
  return id;
}
try {
  const d1 = await addDoc("Department 1", ["X", "Z"]);
  const d2 = await addDoc("Department 2", ["Y", "Z"]);
  const mine = (list) => list.filter((s) => String(s.name).endsWith(run));
  const byName = (list, k) => list.find((s) => s.name === students[k][0]);

  let list = mine(await repo.listStudents("Department 1"));
  check("listStudents(Department 1): X and Z, not Y", list.length === 2 && byName(list, "X") && byName(list, "Z") && !byName(list, "Y"), list);
  check("listStudents(Department 1): Z's document count only counts Department 1", Number(byName(list, "Z")?.document_count) === 1, list);
  list = mine(await repo.listStudents("department 1"));
  check("listStudents matches the department ignoring case", list.length === 2, list);
  list = mine(await repo.listStudents(null));
  check("listStudents(null): everyone, with Z in 2 documents", list.length === 3 && Number(byName(list, "Z").document_count) === 2, list);
  list = mine(await repo.listStudents("\u0000no department"));
  check("listStudents(no department): nobody", list.length === 0, list);

  const z = byName(await repo.listStudents(null), "Z");
  let docs = await repo.listStudentDocuments(z.id, "Department 1");
  check("listStudentDocuments(Z, Department 1): only the Department 1 file", docs.length === 1 && docs[0].id === d1, docs);
  docs = await repo.listStudentDocuments(z.id, null);
  check("listStudentDocuments(Z, null): both files", docs.map((d) => d.id).sort().join() === [d1, d2].sort().join(), docs);
  docs = await repo.listStudentDocuments(z.id, "\u0000no department");
  check("listStudentDocuments(Z, no department): none", docs.length === 0, docs);

  docs = await repo.listDocuments("Department 1");
  check("listDocuments(Department 1): has the Department 1 file, not the Department 2 one", docs.some((d) => d.id === d1) && !docs.some((d) => d.id === d2) && docs.every((d) => d.department === "Department 1"), docs.map((d) => d.department));
  const tables2 = await repo.listTables(d2);
  const t2 = (await repo.listTableDepartments()).find((t) => t.table_id === tables2[0].id);
  check("listTableDepartments: a table maps to its document's department", t2?.department === "Department 2", t2);
} catch (err) {
  check("department filter checks ran", false, `${err.code || ""} ${err.message}`);
}

// ---------- 3. manual entries at the same moment ----------
const DEPT = "Department 2";
// The same repo, but every COMMIT waits `delay` ms first (as if the disk or server were slow).
const slowRepo = (delay) => createRepo({
  query: (...a) => pool.query(...a),
  getConnection: async () => {
    const conn = await pool.getConnection();
    const commit = conn.commit.bind(conn);
    conn.commit = async () => { await new Promise((r) => setTimeout(r, delay)); return commit(); };
    return conn;
  },
});
async function manualState() {
  const [rows] = await pool.query(
    `SELECT d.id, t.row_count,
            (SELECT COUNT(*) FROM doc_cells c WHERE c.table_id = t.id) AS cells,
            (SELECT COUNT(DISTINCT row_index) FROM doc_cells c WHERE c.table_id = t.id) AS saved_rows,
            (SELECT COALESCE(MAX(row_index) + 1, 0) FROM doc_cells c WHERE c.table_id = t.id) AS next_row
       FROM documents d JOIN doc_tables t ON t.document_id = d.id
      WHERE d.file_type = 'manual' AND d.department = ?`, [DEPT]);
  return rows.map((r) => ({ id: r.id, rowCount: Number(r.row_count), cells: Number(r.cells), saved: Number(r.saved_rows), next: Number(r.next_row) }));
}
async function clearManual() {
  await pool.query("DELETE FROM documents WHERE file_type = 'manual' AND department = ?", [DEPT]);
}
async function burst(r, n, label, expectTotal) {
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => r.addManualEntry(
    { name: `DbTest Burst ${run} ${i}`, code: `DB${String(i).padStart(4, "0")}`, resource: "Resource 1", department: DEPT, date: "2026-11-21" }, null)));
  const errors = {};
  for (const x of results) if (x.status === "rejected") errors[x.reason.code || x.reason.message] = (errors[x.reason.code || x.reason.message] || 0) + 1;
  const s = await manualState();
  check(`${label}: all ${n} entries succeed`, Object.keys(errors).length === 0, errors);
  check(`${label}: one "Manual entries - ${DEPT}" document`, s.length === 1, `${s.length} documents`);
  const doc = s[0] || { rowCount: 0, cells: 0, saved: 0, next: 0 };
  check(`${label}: ${expectTotal} rows saved, row_count agrees, no gaps or repeats`, doc.saved === expectTotal && doc.rowCount === expectTotal && doc.next === expectTotal && doc.cells === expectTotal * 5, doc);
}
for (let i = 0; i < 50; i++) studentKeys.push([`dbtest burst ${run} ${i}`, `DB${String(i).padStart(4, "0")}`]);
const [[{ n_before: before }]] = await pool.query("SELECT COUNT(*) AS n_before FROM documents WHERE file_type = 'manual' AND department = ?", [DEPT]);
if (Number(before)) console.log(`(removing ${before} existing ${DEPT} manual-entry document(s) in ${db} first)`);
try {
  for (const [delay, n] of [[0, 50], [30, 20]]) {
    await clearManual();
    const r = delay ? slowRepo(delay) : repo;
    const how = delay ? `COMMIT delayed ${delay} ms` : "normal commits";
    await burst(r, n, `${n} at once, no document yet, ${how}`, n);
    await burst(r, n, `${n} more at once, document exists, ${how}`, 2 * n);
  }
} catch (err) {
  check("manual entry checks ran", false, `${err.code || ""} ${err.message}`);
}

// ---------- 4. resource costs ----------
const { seedCatalog } = await import(new URL("../server/seed.js", import.meta.url).href);
const resName = `dbtest-res-${run}`;
await pool.query("DELETE FROM resources WHERE name LIKE 'dbtest-res-%'");
try {
  const [ins] = await pool.query("INSERT INTO resources (name, name_key, price) VALUES (?, ?, 5)", [resName, resName]);
  let out = await repo.setResourcePrice(ins.insertId, 7.25);
  const [[row]] = await pool.query("SELECT price FROM resources WHERE id = ?", [ins.insertId]);
  check("setResourcePrice returns the old price and saves the new one", out?.before === 5 && out?.name === resName && Number(row.price) === 7.25, { out, row });
  out = await repo.setResourcePrice(999999999, 1);
  check("setResourcePrice on a missing resource returns null", out === null, out);

  const snapshot = async () => JSON.stringify((await pool.query("SELECT id, name, price FROM resources ORDER BY id"))[0]);
  const [marked] = await pool.query("SELECT v FROM app_meta WHERE k = 'catalog_seeded'");
  check("test database is marked as seeded (the API ran on it)", marked.length === 1, marked);
  const before = await snapshot();
  const ran = await seedCatalog(pool, { departments: ["DbTest Seed Dept"], resources: [{ name: resName, value: 999 }, { name: "Resource 1", value: 999 }] });
  check("seedCatalog on a seeded database does nothing", ran === false && (await snapshot()) === before);
  const [[d]] = await pool.query("SELECT COUNT(*) AS n FROM departments WHERE name = 'DbTest Seed Dept'");
  check("seedCatalog on a seeded database adds no names", Number(d.n) === 0, d);
} catch (err) {
  check("resource cost checks ran", false, `${err.code || ""} ${err.message}`);
}
await pool.query("DELETE FROM resources WHERE name LIKE 'dbtest-res-%'");

// ---------- 5. budgets by period ----------
const bDept = `DbTest Budget ${run}`;
await pool.query("DELETE FROM department_budgets WHERE department LIKE 'DbTest Budget %'");
try {
  const [cols] = await pool.query("SELECT COLUMN_NAME AS name, CHARACTER_MAXIMUM_LENGTH AS len FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'department_budgets'");
  const col = (n) => cols.find((c) => c.name === n);
  check("budgets table has period_type and a wide period", !!col("period_type") && Number(col("period").len) >= 12, cols);
  const [cons] = await pool.query("SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'department_budgets'");
  const names = cons.map((c) => c.name);
  check("old month-only check and key are gone, new ones are there", !names.includes("chk_budget_period") && !names.includes("uq_budget_department_period") &&
    names.includes("chk_budget_period_v2") && names.includes("uq_budget_dept_type_period"), names);

  await repo.upsertBudget({ department: bDept, periodType: "month", period: "2026-11", amount: 10, userId: null });
  await repo.upsertBudget({ department: bDept, periodType: "quarter", period: "AY2026-27-Q2", amount: 30, userId: null });
  await repo.upsertBudget({ department: bDept, periodType: "year", period: "AY2026-27", amount: 120, userId: null });
  await repo.upsertBudget({ department: bDept, periodType: "quarter", period: "AY2026-27-Q2", amount: 35.5, userId: null });
  const list = await repo.listBudgets([bDept]);
  const got = Object.fromEntries(list.map((b) => [`${b.period_type}:${b.period}`, Number(b.amount)]));
  check("month, quarter and year budgets saved side by side (quarter updated in place)",
    JSON.stringify(got) === JSON.stringify({ "month:2026-11": 10, "quarter:AY2026-27-Q2": 35.5, "year:AY2026-27": 120 }), got);
  for (const [type, period] of [["quarter", "2026-11"], ["month", "AY2026-27"], ["year", "AY2026-27-Q1"], ["quarter", "AY2026-27-Q5"]]) {
    let refused = false;
    try { await repo.upsertBudget({ department: bDept, periodType: type, period, amount: 1, userId: null }); } catch (err) { refused = /constraint|check/i.test(err.message); }
    check(`database refuses ${type} budget with code ${period}`, refused);
  }
  let negative = false;
  try { await repo.upsertBudget({ department: bDept, periodType: "month", period: "2026-12", amount: -1, userId: null }); } catch { negative = true; }
  check("database still refuses a negative budget", negative);
} catch (err) {
  check("budget period checks ran", false, `${err.code || ""} ${err.message}`);
}
await pool.query("DELETE FROM department_budgets WHERE department LIKE 'DbTest Budget %'");

// ---------- 6. catalog: add, rename, deactivate ----------
const cdName = `DbTest Dept ${run}`;
const cdNew = `DbTest Renamed ${run}`;
const cleanCatalog = async () => {
  await pool.query("DELETE FROM catalog_aliases WHERE name LIKE 'DbTest %'");
  await pool.query("DELETE FROM departments WHERE name LIKE 'DbTest %'");
  await pool.query("DELETE FROM resources WHERE name LIKE 'DbTest %'");
  await pool.query("DELETE FROM department_budgets WHERE department LIKE 'DbTest %'");
  await pool.query("DELETE FROM users WHERE username LIKE 'dbtest-%'");
  await pool.query("DELETE FROM documents WHERE name LIKE 'dbtest-cat-%'");
};
await cleanCatalog();
try {
  const added = await repo.addCatalogItem("department", `  ${cdName} `);
  check("addCatalogItem adds a department (name tidied)", added.id > 0 && (await repo.listDepartments()).some((d) => d.id === added.id && d.name === cdName && Number(d.active) === 1), added);
  check("addCatalogItem refuses the same name in another case", (await repo.addCatalogItem("department", cdName.toUpperCase())).conflict === "name");
  const res = await repo.addCatalogItem("resource", `DbTest Res ${run}`, 3.5);
  check("addCatalogItem adds a resource with its cost", Number((await repo.listResources()).find((r) => r.id === res.id)?.price) === 3.5, res);

  // Something stored under the department's name in each place a rename must reach.
  await pool.query("INSERT INTO users (username, username_key, password_hash, role, department, created_at) VALUES (?, ?, 'x', 'department_worker', ?, NOW())",
    [`dbtest-${run}`, `dbtest-${run}`, cdName.toLowerCase()]);
  const [doc] = await pool.query("INSERT INTO documents (name, file_type, uploaded_at, department) VALUES (?, 'csv', NOW(), ?)", [`dbtest-cat-${run}`, cdName]);
  await repo.upsertBudget({ department: cdName, periodType: "month", period: "2026-11", amount: 50, userId: null });

  let out = await repo.renameCatalogItem("department", added.id, cdNew);
  check("rename moves accounts, documents and budgets", out.after === cdNew && out.moved.users === 1 && out.moved.documents === 1 && out.moved.budgets === 1, out);
  const [[u]] = await pool.query("SELECT department FROM users WHERE username = ?", [`dbtest-${run}`]);
  const [[d]] = await pool.query("SELECT department FROM documents WHERE id = ?", [doc.insertId]);
  const moved = await repo.listBudgets([cdNew]);
  check("the stored names really changed", u.department === cdNew && d.department === cdNew && moved.length === 1, { u, d, moved });
  const aliasRows = (await repo.listAliases()).filter((a) => a.kind === "department" && Number(a.target_id) === added.id);
  check("old name kept as an alias of the department", aliasRows.map((a) => a.name).join() === cdName, aliasRows);

  const other = await repo.addCatalogItem("department", `DbTest Other ${run}`);
  check("another department can't take the old name", (await repo.renameCatalogItem("department", other.id, cdName)).conflict === "alias");
  check("another department can't take the current name", (await repo.renameCatalogItem("department", other.id, cdNew)).conflict === "name");
  check("adding the old name as a new department is refused", (await repo.addCatalogItem("department", cdName)).conflict === "alias");
  check("rename of a missing department", (await repo.renameCatalogItem("department", 999999999, "DbTest Nobody")).missing === true);

  out = await repo.renameCatalogItem("department", added.id, cdName);
  const back = (await repo.listAliases()).filter((a) => a.kind === "department" && Number(a.target_id) === added.id).map((a) => a.name);
  check("renaming back swaps the alias", out.after === cdName && back.join() === cdNew, back);

  // A failed rename leaves everything as it was: a leftover budget already stored under the new name for the
  // same month makes the budgets UPDATE hit the unique key, and the whole transaction rolls back.
  const ghost = `DbTest Ghost ${run}`;
  await repo.upsertBudget({ department: ghost, periodType: "month", period: "2026-11", amount: 1, userId: null });
  const aliasesBefore = JSON.stringify(await repo.listAliases());
  let threw = false;
  try { await repo.renameCatalogItem("department", added.id, ghost); } catch (err) { threw = err.code === "ER_DUP_ENTRY"; }
  const still = (await repo.listDepartments()).find((x) => x.id === added.id);
  const [[u2]] = await pool.query("SELECT department FROM users WHERE username = ?", [`dbtest-${run}`]);
  check("a rename that fails part-way changes nothing (rolled back)", threw && still.name === cdName && u2.department === cdName &&
    JSON.stringify(await repo.listAliases()) === aliasesBefore && (await repo.listBudgets([cdName])).length === 1, { threw, name: still?.name, user: u2.department });

  const off = await repo.setCatalogActive("department", added.id, false);
  check("deactivate", off?.before === true && Number((await repo.listDepartments()).find((x) => x.id === added.id).active) === 0, off);
  const on = await repo.setCatalogActive("department", added.id, true);
  check("reactivate", on?.before === false && Number((await repo.listDepartments()).find((x) => x.id === added.id).active) === 1, on);
  check("deactivate a missing record", (await repo.setCatalogActive("resource", 999999999, false)) === null);
} catch (err) {
  check("catalog checks ran", false, `${err.code || ""} ${err.message}`);
}
await cleanCatalog();

// ---------- 7. fresh install: schema.sql on empty tables ----------
{
  const fs = await import("node:fs");
  const sql = fs.readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8");
  const statements = sql.split(/\r?\n/).filter((l) => !l.trim().startsWith("--")).join("\n").split(/;\s*(?:\n|$)/).map((x) => x.trim()).filter(Boolean);
  const names = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
  const P = "zz_fresh_";
  const prefix = (stmt) => names.reduce((x, n) => x.replace(new RegExp(`\\b${n}\\b`, "g"), P + n), stmt).replace(/\b(chk_\w+)/g, `${P}$1`);
  const conn = await pool.getConnection();
  const dropAll = async () => {
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const n of names) await conn.query(`DROP TABLE IF EXISTS ${P}${n}`);
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
  };
  try {
    await dropAll();
    for (const st of statements) await conn.query(prefix(st));
    const [tbls] = await conn.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'zz\\_fresh\\_%'");
    check(`fresh install: all ${names.length} tables created`, tbls.length === names.length, tbls.map((x) => x.t));
    const [cols] = await conn.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'zz\\_fresh\\_%'");
    const has = (t, c) => cols.some((x) => x.t === P + t && x.c === c);
    check("fresh install: active columns, aliases, period_type and app_meta", has("departments", "active") && has("resources", "active") && has("resources", "price") &&
      has("catalog_aliases", "target_id") && has("department_budgets", "period_type") && has("app_meta", "v"), cols.length);
    await conn.query(`INSERT INTO ${P}department_budgets (department, period_type, period, amount, updated_at) VALUES ('X', 'quarter', 'AY2026-27-Q1', 5, NOW())`);
    let refused = false;
    try { await conn.query(`INSERT INTO ${P}department_budgets (department, period_type, period, amount, updated_at) VALUES ('X', 'month', 'AY2026-27', 5, NOW())`); } catch { refused = true; }
    check("fresh install: budget period check works", refused);
  } catch (err) {
    check("fresh install checks ran", false, `${err.code || ""} ${err.message}`);
  } finally {
    await dropAll().catch(() => {});
    conn.release();
  }
}

// ---------- clean up everything this run added ----------
await clearManual();
if (madeDocs.length) await pool.query("DELETE FROM documents WHERE id IN (?)", [madeDocs]);
await pool.query("DELETE FROM students WHERE (name_key, code) IN (?)", [studentKeys]);
await pool.end();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
