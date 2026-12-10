// Report filters, CSV table, worker scoping and the activity log: runs the real API (createApp)
// against an in-memory fake repo, so it needs no database and changes nothing.
// Run with: node reports-audit-test.mjs
import fs from "node:fs";
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { buildReport } from "./server/reports.js";

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const RESOURCES = ["Resource 1", "Pantry visit", "Care coordination meeting", "Wellbeing check-in"];
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const TABLES = {
  // Uploaded to Retriever Care. Row 4 says Retriever Essentials, row 5 Department 1 with no date.
  1: [
    ["Ann Lee", "AB1234", "Care coordination meeting", "Retriever Care", "2026-10-02"],
    ["Ann Lee", "AB1234", "Wellbeing check-in", "Retriever Care", "2026-11-03"],
    ["Bo Kim", "CD5678", "Wellbeing check-in", "Retriever Care", "2026-11-20"],
    ["Cy Day", "EF9012", "Pantry visit", "Retriever Essentials", "2026-11-04"],
    ["Dee Park", "GH3456", "Resource 1", "Department 1", ""],
  ],
  // Uploaded to Department 1. Row 1 says Retriever Care.
  2: [
    ["Eve Ng", "IJ7890", "Wellbeing check-in", "Retriever Care", "2026-11-05"],
    ["Fay Wu", "KL1122", "Resource 1", "Department 1", "2026-09-30"],
  ],
};
const NAMES = ["Ann Lee", "Bo Kim", "Cy Day", "Dee Park", "Eve Ng", "Fay Wu", "AB1234", "CD5678", "EF9012", "GH3456", "IJ7890", "KL1122"];
const listAllColumns = async () => Object.keys(TABLES).flatMap((t) => columns.map((name, i) => ({ table_id: Number(t), col_index: i, name })));
const listCells = async (t, cols) =>
  TABLES[t].flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 && row[c] ? row[c] : null })));

const users = new Map();
const addUser = (u) => users.set(u.name, { fullName: null, department: null, requestedRole: null, ...u });
addUser({ id: 1, name: "admin1", role: "admin" });
addUser({ id: 2, name: "head1", role: "department_head", department: "Retriever Care" });
addUser({ id: 3, name: "worker1", role: "department_worker", department: "Retriever Care" });
addUser({ id: 4, name: "asker", role: "department_worker", department: "Retriever Essentials", requestedRole: "department_head" });
addUser({ id: 5, name: "asker2", role: "department_worker", department: "Department 2", requestedRole: "department_head" });
addUser({ id: 6, name: "admin2", role: "admin" });
const token = (name) => `t-${name}`;

let auditLog = [];
let auditBroken = false;
const budgets = new Map();
const docs = new Map([[1, { id: 1, name: "care-usage.csv", department: "Retriever Care" }]]);

const repo = {
  findSession: async (h) => {
    const u = [...users.values()].find((x) => hashToken(token(x.name)) === h);
    return u ? { ...u } : null;
  },
  countAdmins: async () => [...users.values()].filter((u) => u.role === "admin").length,
  findUserByKey: async (k) => (users.has(k) ? { ...users.get(k) } : null),
  listUsers: async () => [...users.values()],
  updateUser: async (k, ch) => Object.assign(users.get(k), ch),
  deleteUserByKey: async (k) => users.delete(k),
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => RESOURCES.map((name, i) => ({ id: i + 1, name, price: 10 })),
  listGpas: async () => [],
  listAllColumns,
  listCells,
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }, { table_id: 2, department: "Department 1" }],
  insertDocument: async () => 77,
  getDocument: async (id) => docs.get(id) || null,
  deleteDocument: async (id) => docs.delete(id),
  listBudgets: async (depts) => [...budgets.values()].filter((b) => depts.includes(b.department)),
  upsertBudget: async ({ department, period, amount }) => budgets.set(`${department}|${period}`, { department, period, amount, updated_at: new Date() }),
  addAudit: async (e) => {
    if (auditBroken) throw Object.assign(new Error("table missing"), { code: "ER_NO_SUCH_TABLE" });
    auditLog.push({ id: auditLog.length + 1, user_id: e.userId, action: e.action, detail: e.detail, created_at: new Date() });
  },
  listAudit: async ({ q, limit }) => {
    const name = (id) => [...users.values()].find((u) => u.id === id)?.name || null;
    return auditLog
      .map((e) => ({ ...e, username: name(e.user_id) }))
      .filter((e) => !q || [e.action, e.detail, e.username].some((v) => String(v || "").includes(q)))
      .reverse()
      .slice(0, limit);
  },
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function call(who, method, path, body) {
  const headers = who ? { cookie: `sid=${token(who)}` } : {};
  if (method !== "GET") headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
}
const report = (who, qs = "") => call(who, "GET", `/api/reports/resources${qs}`);

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`}`);
}
const tableSum = (t) => t.reduce((n, r) => n + r.uses, 0);

// ---------- no filter: the numbers stay as they are ----------
const direct = await buildReport(await listAllColumns(), listCells,
  { resources: RESOURCES, departments: DEPTS, values: Object.fromEntries(RESOURCES.map((n) => [n.toLowerCase(), 10])) }, {});
let r = await report("admin1");
const pick = (x) => ({ totals: x.totals, byResource: x.byResource.map((i) => [i.name, i.uses]), byDepartment: x.byDepartment, byMonth: x.byMonth, spent: x.finance.totalSpent });
check("admin, no filter: same numbers as the report without filters", r.status === 200 && JSON.stringify(pick(r.data)) === JSON.stringify(pick(direct)), { api: pick(r.data), direct: pick(direct) });
check("admin, no filter: all 7 uses", r.data.totals.uses === 7, r.data.totals);
r = await report("head1");
check("head, no filter: all 7 uses (heads see every department)", r.data.totals.uses === 7, r.data.totals);

// ---------- filters ----------
r = await report("admin1", "?from=2026-11-01&to=2026-11-30");
check("date range keeps only November (4 uses)", r.data.totals.uses === 4, r.data.totals);
check("date range drops rows without a date", !r.data.table.some((x) => x.month === "(no date)"), r.data.table);
r = await report("admin1", "?department=retriever%20care");
check("department filter (any case): 4 Retriever Care uses", r.data.totals.uses === 4 && r.data.filters.department === "Retriever Care", r.data.filters);
r = await report("admin1", "?resource=Wellbeing%20check-in");
check("resource filter: 3 uses", r.data.totals.uses === 3, r.data.totals);
r = await report("admin1", "?from=2026-11-01&department=Retriever%20Care&resource=Wellbeing%20check-in");
check("all filters together: 3 uses", r.data.totals.uses === 3, r.data.totals);
r = await report("admin1", "?from=2026-11-01&to=2026-11-30");
check("filtered finance follows the filter", r.data.finance.totalSpent === 40, r.data.finance.totalSpent);
for (const [qs, why] of [["?from=2026-13-01", "bad month"], ["?from=2026-02-30", "impossible date"], ["?from=11/01/2026", "wrong format"],
  ["?from=2026-11-30&to=2026-11-01", "start after end"], ["?department=Admin", "unknown department"], ["?resource=Gold", "unknown resource"]]) {
  r = await report("admin1", qs);
  check(`invalid filter refused: ${why}`, r.status === 400, `${r.status} ${r.text}`);
}

// ---------- the CSV table ----------
r = await report("admin1");
check("table rows are only resource, department, month, uses",
  r.data.table.every((x) => JSON.stringify(Object.keys(x)) === '["resource","department","month","uses"]'), r.data.table[0]);
check("table adds up to the total", tableSum(r.data.table) === 7, tableSum(r.data.table));
check("table has no student names or codes", NAMES.every((n) => !JSON.stringify(r.data.table).includes(n)), r.data.table);
r = await report("admin1", "?department=Retriever%20Care&from=2026-11-01");
check("filtered table matches the filtered total", tableSum(r.data.table) === r.data.totals.uses && r.data.table.every((x) => x.department === "Retriever Care"), r.data.table);

// ---------- workers: always their own department ----------
r = await report("worker1");
check("worker, no filter: only their department's 3 uses", r.status === 200 && r.data.totals.uses === 3, r.data.totals);
check("worker: every table row is their department", r.data.table.length > 0 && r.data.table.every((x) => x.department === "Retriever Care"), r.data.table);
check("worker: other departments show 0", r.data.byDepartment.filter((d) => d.name !== "Retriever Care").every((d) => d.uses === 0), r.data.byDepartment);
check("worker: no student from another department or another department's file appears",
  ["Cy Day", "Dee Park", "Eve Ng", "Fay Wu"].every((n) => !r.text.includes(n)), "leak");
check("worker: CSV table has no student names", NAMES.every((n) => !JSON.stringify(r.data.table).includes(n)), r.data.table);
check("worker: report says it's scoped", r.data.filters.scope === "Retriever Care", r.data.filters);
r = await report("worker1", "?from=2026-11-01");
check("worker + date filter: 2 uses, still own department", r.data.totals.uses === 2, r.data.totals);
r = await report("worker1", "?department=Retriever%20Care");
check("worker filtering their own department is fine", r.status === 200 && r.data.totals.uses === 3, r.data.totals);
r = await report("worker1", "?department=Department%201");
check("worker asking for another department is refused", r.status === 403 && !NAMES.some((n) => r.text.includes(n)), `${r.status} ${r.text}`);
r = await report("worker1", "?resource=Resource%201");
check("worker + resource used only elsewhere: 0 uses", r.status === 200 && r.data.totals.uses === 0, r.data.totals);
r = await report(null);
check("report without login is 401", r.status === 401, r.status);

// ---------- activity log: what gets recorded ----------
auditLog = [];
r = await call("worker1", "POST", "/api/documents", {
  name: "new-care.csv", type: "csv", department: "Retriever Care",
  tables: [{ title: "Sheet1", columns, rows: [["Gus Li", "MN3344", "Wellbeing check-in", "Retriever Care", "2026-11-21"]] }],
  students: [{ name: "Gus Li", code: "MN3344" }],
});
check("upload works", r.status === 201, r.text);
check("upload is logged", auditLog.at(-1)?.action === "document.upload" && /worker1: uploaded "new-care\.csv" to Retriever Care \(1 table, 1 rows/.test(auditLog.at(-1).detail) && auditLog.at(-1).user_id === 3, auditLog.at(-1));
r = await call("head1", "DELETE", "/api/documents/1");
check("document delete is logged", r.status === 204 && auditLog.at(-1)?.action === "document.delete" && /head1: deleted "care-usage\.csv" \(document 1, Retriever Care\)/.test(auditLog.at(-1).detail), auditLog.at(-1));
r = await call("admin1", "PATCH", "/api/users/worker1", { department: "Retriever Essentials" });
check("department change is logged", r.status === 200 && auditLog.at(-1)?.action === "user.department" && /changed worker1: department Retriever Care -> Retriever Essentials/.test(auditLog.at(-1).detail), auditLog.at(-1));
r = await call("admin1", "PATCH", "/api/users/worker1", { role: "department_head", department: "Retriever Care" });
check("role change is logged with both changes", r.status === 200 && auditLog.at(-1)?.action === "user.role" && /role department_worker -> department_head, department Retriever Essentials -> Retriever Care/.test(auditLog.at(-1).detail), auditLog.at(-1));
const before = auditLog.length;
r = await call("admin1", "PATCH", "/api/users/worker1", { role: "department_head" });
check("a save that changes nothing logs nothing", r.status === 200 && auditLog.length === before, auditLog.slice(before));
r = await call("admin1", "POST", "/api/users/asker/approve-head");
check("approval is logged", r.status === 200 && auditLog.at(-1)?.action === "user.approve-head" && /approved asker's Department head request \(Retriever Essentials\)/.test(auditLog.at(-1).detail), auditLog.at(-1));
r = await call("admin1", "POST", "/api/users/asker2/decline-head");
check("decline is logged", r.status === 200 && auditLog.at(-1)?.action === "user.decline-head" && /declined asker2's/.test(auditLog.at(-1).detail), auditLog.at(-1));
r = await call("head1", "PUT", "/api/budgets/Retriever%20Care/2026-11", { amount: 300 });
check("first budget is logged as 'was not set'", r.status === 200 && auditLog.at(-1)?.action === "budget.set" && /set the Retriever Care budget for 2026-11 to \$300\.00 \(was not set\)/.test(auditLog.at(-1).detail), auditLog.at(-1));
r = await call("head1", "PUT", "/api/budgets/Retriever%20Care/2026-11", { amount: "250.5" });
check("budget change is logged with the old amount", /to \$250\.50 \(was \$300\.00\)/.test(auditLog.at(-1)?.detail || ""), auditLog.at(-1));
r = await call("admin1", "DELETE", "/api/users/asker2");
check("account removal is logged", r.status === 204 && auditLog.at(-1)?.action === "user.remove", auditLog.at(-1));
check("no password or hash in any entry", auditLog.every((e) => !/password_hash|s1\$|longpassword/i.test(e.detail)), auditLog);
auditBroken = true;
r = await call("head1", "PUT", "/api/budgets/Retriever%20Care/2026-12", { amount: 10 });
check("a broken activity log never blocks the action", r.status === 200 && budgets.has("Retriever Care|2026-12"), r.text);
auditBroken = false;

// ---------- activity log: who can read it ----------
r = await call("admin1", "GET", "/api/audit");
check("admin reads the activity log, newest first", r.status === 200 && r.data.entries[0].action === "user.remove" && r.data.entries.length === auditLog.length, r.data?.entries?.[0]);
check("entries have only id, at, user, action, detail", r.data.entries.every((e) => JSON.stringify(Object.keys(e)) === '["id","at","user","action","detail"]'), r.data.entries[0]);
r = await call("admin1", "GET", "/api/audit?q=budget");
check("search narrows the list", r.status === 200 && r.data.entries.length === 2 && r.data.entries.every((e) => e.action === "budget.set"), r.data.entries);
for (const who of ["worker1", "head1"]) {
  r = await call(who, "GET", "/api/audit");
  check(`${who} can't read the activity log`, r.status === 403, r.status);
}
r = await call(null, "GET", "/api/audit");
check("activity log without login is 401", r.status === 401, r.status);

// ---------- command-line scripts: what they log ----------
for (const file of ["scripts/reset-password.js", "scripts/make-admin.js"]) {
  const src = fs.readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
  const logged = src.split("\n").filter((l) => l.includes("await logActivity("));
  check(`${file} logs its change once, with user_id NULL`, /VALUES \(NULL, \?, \?, \?\)/.test(src) && logged.length === 1, logged);
  check(`${file} never logs a password or hash`, logged.every((l) => !/\$\{[^}]*\b(password|again|hash)\b/.test(l)), logged);
}

// ---------- upload types: CSV and Excel (.xlsx) only ----------
const upload = (type, cookieUser = "head1", url = base) =>
  fetch(`${url}/api/documents`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `sid=${token(cookieUser)}` },
    body: JSON.stringify({
      name: `file.${type}`, type, department: "Retriever Care",
      tables: [{ title: "Sheet1", columns, rows: [["Hal Ito", "OP5566", "Wellbeing check-in", "Retriever Care", "2026-11-22"]] }],
      students: [{ name: "Hal Ito", code: "OP5566" }],
    }),
  }).then(async (res) => ({ status: res.status, data: await res.json().catch(() => null) }));
for (const type of ["pdf", "json", "xls", "tsv", "txt"]) {
  r = await upload(type);
  check(`upload type ${type} is refused with 415`, r.status === 415 && r.data?.error === "Only CSV and Excel files can be uploaded.", r);
}
for (const type of ["csv", "xlsx", "XLSX"]) {
  r = await upload(type);
  check(`upload type ${type} is accepted`, r.status === 201, r);
}
// An old .env (ALLOWED_UPLOADS=pdf,csv,xlsx,json) can't bring PDF or JSON back.
const oldEnvServer = http.createServer(createApp({ repo, config: { allowedUploads: ["pdf", "csv", "xlsx", "json"] } }));
await new Promise((res) => oldEnvServer.listen(0, "127.0.0.1", res));
const oldBase = `http://127.0.0.1:${oldEnvServer.address().port}`;
r = await upload("pdf", "head1", oldBase);
check("an old ALLOWED_UPLOADS list can't re-enable PDF", r.status === 415 && r.data?.error === "Only CSV and Excel files can be uploaded.", r);
r = await upload("json", "head1", oldBase);
check("an old ALLOWED_UPLOADS list can't re-enable JSON", r.status === 415, r);
r = await upload("xlsx", "head1", oldBase);
check("Excel still works with the old list", r.status === 201, r);
oldEnvServer.close();

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
