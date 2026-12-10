// Budget permission test: runs the real API (createApp) against an in-memory fake repo, so it needs
// no database and changes nothing. Run with: node budget-permissions-test.mjs
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", fullName: null, department: null },
  head: { id: 2, name: "head1", role: "department_head", fullName: "Head One", department: "Retriever Care" },
  headNoDept: { id: 3, name: "head2", role: "department_head", fullName: "Head Two", department: null },
  worker: { id: 4, name: "worker1", role: "department_worker", fullName: "Worker One", department: "Retriever Care" },
  guest: { id: 5, name: "guest1", role: "guest", fullName: "Guest One", department: "Retriever Care" },
};
const tokens = Object.fromEntries(Object.keys(USERS).map((k) => [k, `token-${k}`]));

// One uploaded table: Retriever Care used Resource 1 ($5) twice in November, Department 1 once.
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const rows = [
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-11-02"],
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-11-03"],
  ["Bo Kim", "CD5678", "Resource 1", "Department 1", "2026-11-03"],
];
const budgets = new Map(); // "department|period" -> row
const writes = [];

const repo = {
  findSession: async (hash) => Object.entries(tokens).map(([k, t]) => hashToken(t) === hash && USERS[k]).find(Boolean) || null,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [{ id: 1, name: "Resource 1", price: 5 }],
  listGpas: async () => [],
  listAllColumns: async () => columns.map((name, i) => ({ table_id: 1, col_index: i, name })),
  listCells: async (tableId, cols) =>
    rows.flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 ? row[c] : null }))),
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }],
  listBudgets: async (departments) =>
    [...budgets.values()].filter((b) => departments.includes(b.department)).map((b) => ({ ...b, set_by: USERS.admin.name })),
  upsertBudget: async ({ department, period, amount, userId }) => {
    writes.push({ department, period, amount, userId });
    budgets.set(`${department}|${period}`, { department, period, amount, updated_at: new Date() });
  },
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

async function call(who, method, path, body) {
  const headers = who ? { cookie: `sid=${tokens[who]}` } : {};
  if (method !== "GET") headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const put = (who, dept, period, amount) => call(who, "PUT", `/api/budgets/${encodeURIComponent(dept)}/${period}`, { amount });

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${detail}`}`);
}
const expectStatus = async (name, p, status) => {
  const r = await p;
  check(name, r.status === status, `got ${r.status} ${JSON.stringify(r.data)}`);
  return r;
};

// --- admin: any department ---
let r = await expectStatus("admin reads budgets", call("admin", "GET", "/api/budgets"), 200);
check("admin sees every department", JSON.stringify(r.data.departments) === JSON.stringify(DEPTS), JSON.stringify(r.data.departments));
await expectStatus("admin sets Department 1", put("admin", "Department 1", "2026-11", 100), 200);
await expectStatus("admin sets Retriever Care", put("admin", "Retriever Care", "2026-11", "250.50"), 200);
await expectStatus("admin sets zero", put("admin", "Retriever Essentials", "2026-11", 0), 200);
await expectStatus("department name is matched ignoring case", put("admin", "retriever care", "2026-12", 10), 200);
check("stored under the listed name", budgets.has("Retriever Care|2026-12"));

// --- head: only their own department ---
r = await expectStatus("head reads budgets", call("head", "GET", "/api/budgets"), 200);
check("head sees only their department", JSON.stringify(r.data.departments) === JSON.stringify(["Retriever Care"]), JSON.stringify(r.data.departments));
check("head gets only their budgets", r.data.budgets.every((b) => b.department === "Retriever Care") && r.data.budgets.length === 2, JSON.stringify(r.data.budgets));
check("head gets only their spending", r.data.spending.length === 1 && r.data.spending[0].department === "Retriever Care", JSON.stringify(r.data.spending));
check("spending matches resource values (2 uses x $5)", r.data.spending[0]?.spent === 10 && r.data.spending[0]?.period === "2026-11", JSON.stringify(r.data.spending));
await expectStatus("head sets own department", put("head", "Retriever Care", "2026-11", 300), 200);
check("head's amount saved with their id", budgets.get("Retriever Care|2026-11").amount === 300 && writes.at(-1).userId === USERS.head.id);
const before = writes.length;
await expectStatus("head can't set another department", put("head", "Department 1", "2026-11", 1), 403);
check("nothing written for the refused head request", writes.length === before);
await expectStatus("head with no department can't read", call("headNoDept", "GET", "/api/budgets"), 403);
await expectStatus("head with no department can't set", put("headNoDept", "Retriever Care", "2026-11", 1), 403);

// --- worker, guest, logged out: refused ---
// Budgets are for admins and department heads: a worker can't read them.
await expectStatus("worker can't read budgets", call("worker", "GET", "/api/budgets"), 403);
await expectStatus("worker can't set own department", put("worker", "Retriever Care", "2026-11", 1), 403);
// A guest isn't part of the organization: no budgets.
await expectStatus("guest can't read budgets", call("guest", "GET", "/api/budgets"), 403);
await expectStatus("guest can't set", put("guest", "Retriever Care", "2026-11", 1), 403);
await expectStatus("logged out can't read", call(null, "GET", "/api/budgets"), 401);
await expectStatus("logged out can't set", put(null, "Retriever Care", "2026-11", 1), 401);

// --- amounts and months ---
const n = writes.length;
await expectStatus("negative amount refused", put("admin", "Department 1", "2026-11", -1), 400);
await expectStatus("negative text amount refused", put("admin", "Department 1", "2026-11", "-0.01"), 400);
await expectStatus("non-number refused", put("admin", "Department 1", "2026-11", "lots"), 400);
await expectStatus("missing amount refused", put("admin", "Department 1", "2026-11", undefined), 400);
await expectStatus("3 decimal places refused", put("admin", "Department 1", "2026-11", 1.234), 400);
await expectStatus("month 13 refused", put("admin", "Department 1", "2026-13", 5), 400);
await expectStatus("bad month format refused", put("admin", "Department 1", "Nov-2026", 5), 400);
await expectStatus("unknown department is 404", put("admin", "Department 9", "2026-11", 5), 404);
check("no writes from refused requests", writes.length === n, `${writes.length - n} extra writes`);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
