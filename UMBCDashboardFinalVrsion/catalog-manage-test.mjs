// Catalog management test: adding, renaming and deactivating departments and resources from the app. Runs the
// real API (createApp) against an in-memory fake repo, so it needs no database and changes nothing.
// Run with: node catalog-manage-test.mjs   (the real SQL behind renames is in npm run test:db)
//   1. Only admins may add, rename or (de)activate (heads, workers, guests 403; logged out 401).
//   2. Names are checked; duplicates and old names of other records are refused (409).
//   3. A rename keeps the old name as an alias: old uploads count under the new name in every report, a worker
//      in the renamed department still sees exactly their own data, and an upload whose rows use the old
//      name is accepted while a different department is still refused.
//   4. Deactivated records leave the pick lists and take no new data, but their past data still counts.
//   5. Every change is in the activity log.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { unlistedWarnings } from "./server/reports.js";
import { formatTable } from "./server/format.js";

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

// ---------- fake database ----------
const departments = ["Department 1", "Department 2", "Retriever Care"].map((name, i) => ({ id: i + 1, name, active: 1 }));
const resources = [
  { id: 1, name: "Resource 1", price: 5, active: 1 },
  { id: 2, name: "Resource 2", price: 6, active: 1 },
  { id: 3, name: "Pantry visit", price: 10, active: 1 },
];
const aliases = []; // { kind, name, target_id }
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", department: null },
  head: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  d1Worker: { id: 3, name: "d1worker", role: "department_worker", department: "Department 1" },
  d2Worker: { id: 4, name: "d2worker", role: "department_worker", department: "Department 2" },
  guest: { id: 5, name: "guest1", role: "guest", department: "Retriever Care" },
};
const tokens = Object.fromEntries(Object.keys(USERS).map((k) => [k, `token-${k}`]));
const docs = [{ table_id: 1, department: "Department 1" }, { table_id: 2, department: "Department 2" }];
const budgets = [{ department: "Department 1", period_type: "month", period: "2026-11", amount: 100 }];
// Table 1 (a Department 1 upload) and table 2 (Department 2). Cells keep the names they were written with.
const tables = {
  1: [["Ann Lee", "AB1234", "Resource 1", "Department 1", "2026-11-02"], ["Ann Lee", "AB1234", "Resource 1", "Department 1", "2026-11-03"],
    ["Bo Kim", "CD5678", "Resource 2", "", "2026-11-04"]],
  2: [["Cy Day", "EF9012", "Resource 2", "Department 2", "2026-11-05"]],
};
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const audits = [];
const uploads = [];
const entries = [];
const signups = [];
const key = (n) => String(n).trim().replace(/\s+/g, " ").toLowerCase();
const rowsOf = (kind) => (kind === "resource" ? resources : departments);

const repo = {
  findSession: async (hash) => {
    const k = Object.keys(tokens).find((x) => hashToken(tokens[x]) === hash);
    return k ? { ...USERS[k] } : null;
  },
  countUsers: async () => 5,
  createUser: async (u) => (signups.push(u), 100 + signups.length),
  createSession: async () => {},
  listDepartments: async () => departments.map((d) => ({ ...d })),
  listResources: async () => resources.map((r) => ({ ...r })),
  listAliases: async () => aliases.map((a) => ({ ...a })),
  addCatalogItem: async (kind, name, price = 0) => {
    const list = rowsOf(kind);
    if (list.some((r) => key(r.name) === key(name))) return { conflict: "name" };
    if (aliases.some((a) => a.kind === kind && key(a.name) === key(name))) return { conflict: "alias" };
    const id = Math.max(...list.map((r) => r.id)) + 1;
    list.push(kind === "resource" ? { id, name, price, active: 1 } : { id, name, active: 1 });
    return { id };
  },
  renameCatalogItem: async (kind, id, newName) => {
    const list = rowsOf(kind);
    const cur = list.find((r) => r.id === id);
    if (!cur) return { missing: true };
    const before = cur.name;
    const moved = { users: 0, documents: 0, budgets: 0 };
    if (before === newName) return { before, after: newName, moved };
    if (key(newName) !== key(before)) {
      if (list.some((r) => r.id !== id && key(r.name) === key(newName))) return { conflict: "name" };
      const a = aliases.find((x) => x.kind === kind && key(x.name) === key(newName));
      if (a && a.target_id !== id) return { conflict: "alias" };
      if (a) aliases.splice(aliases.indexOf(a), 1);
      aliases.push({ kind, name: before, target_id: id });
    }
    cur.name = newName;
    if (kind === "department") {
      for (const u of Object.values(USERS)) if (key(u.department || "") === key(before)) { u.department = newName; moved.users++; }
      for (const d of docs) if (key(d.department) === key(before)) { d.department = newName; moved.documents++; }
      for (const b of budgets) if (key(b.department) === key(before)) { b.department = newName; moved.budgets++; }
    }
    return { before, after: newName, moved };
  },
  setCatalogActive: async (kind, id, active) => {
    const cur = rowsOf(kind).find((r) => r.id === id);
    if (!cur) return null;
    const before = cur.active === 1;
    cur.active = active ? 1 : 0;
    return { name: cur.name, before };
  },
  setResourcePrice: async () => null,
  listGpas: async () => [],
  listAllColumns: async () => Object.keys(tables).flatMap((t) => columns.map((name, i) => ({ table_id: Number(t), col_index: i, name }))),
  listCells: async (tableId, cols) =>
    tables[tableId].flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 ? row[c] : null }))),
  listTableDepartments: async () => docs.map((d) => ({ ...d })),
  listBudgets: async (depts) => budgets.filter((b) => depts.includes(b.department)),
  addAudit: async (a) => audits.push(a),
  insertDocument: async (doc) => (uploads.push(doc), 500 + uploads.length),
  addManualEntry: async (e) => (entries.push(e), { newStudent: true, documentId: 1 }),
  listDocuments: async () => [],
  findUserByKey: async (k) => { const u = Object.values(USERS).find((x) => x.name === k); return u ? { ...u, hash: "x" } : null; },
  updateUser: async (k, v) => Object.assign(Object.values(USERS).find((x) => x.name === k), v),
  countAdmins: async () => 1,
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
const expectStatus = async (name, p, status) => {
  const r = await p;
  check(name, r.status === status, `got ${r.status} ${JSON.stringify(r.data)}`);
  return r;
};
const lastAudit = () => audits.at(-1) || {};
const upload = (who, department, rows) => call(who, "POST", "/api/documents", {
  name: "t.csv", type: "csv", size: 1, department, students: [{ name: "Ann Lee", code: "AB1234" }],
  tables: [{ title: "Sheet1", columns, rows }],
});
const report = (who, q = "") => call(who, "GET", `/api/reports/resources${q}`);
const dept = (r, name) => r.data.byDepartment.find((d) => d.name === name);

// ---------- 1. permissions ----------
const snapshot = () => JSON.stringify({ departments, resources, aliases });
const before = snapshot();
for (const who of ["head", "d1Worker", "guest"]) {
  await expectStatus(`${who} can't add a department`, call(who, "POST", "/api/admin/departments", { name: "New Dept" }), 403);
  await expectStatus(`${who} can't add a resource`, call(who, "POST", "/api/admin/resources", { name: "New Res", price: 1 }), 403);
  await expectStatus(`${who} can't rename a department`, call(who, "PATCH", "/api/admin/departments/1", { name: "X Dept" }), 403);
  await expectStatus(`${who} can't deactivate a department`, call(who, "PATCH", "/api/admin/departments/1", { active: false }), 403);
  await expectStatus(`${who} can't rename a resource`, call(who, "PATCH", "/api/admin/resources/1", { name: "X Res" }), 403);
  await expectStatus(`${who} can't deactivate a resource`, call(who, "PATCH", "/api/admin/resources/1", { active: false }), 403);
}
await expectStatus("logged out can't add a department", call(null, "POST", "/api/admin/departments", { name: "New Dept" }), 401);
await expectStatus("logged out can't rename a department", call(null, "PATCH", "/api/admin/departments/1", { name: "X Dept" }), 401);
await expectStatus("logged out can't add a resource", call(null, "POST", "/api/admin/resources", { name: "New Res", price: 1 }), 401);
check("refused requests changed nothing and logged nothing", snapshot() === before && audits.length === 0);

// ---------- 2. names ----------
for (const [label, name] of [["one letter", "A"], ["too long", "x".repeat(101)], ["not text", 42], ["empty", "   "],
  ["reserved Other", "other (not on the list)"], ["reserved no-department", "(no department)"], ["control character", "Dept\u0007"]]) {
  await expectStatus(`department name refused: ${label}`, call("admin", "POST", "/api/admin/departments", { name }), 400);
}
await expectStatus("resource needs a cost", call("admin", "POST", "/api/admin/resources", { name: "Bus pass" }), 400);
await expectStatus("resource cost is checked", call("admin", "POST", "/api/admin/resources", { name: "Bus pass", price: "1.234" }), 400);
await expectStatus("nothing to change", call("admin", "PATCH", "/api/admin/departments/1", {}), 400);
await expectStatus("active must be true or false", call("admin", "PATCH", "/api/admin/departments/1", { active: "no" }), 400);
await expectStatus("cost and name together refused", call("admin", "PATCH", "/api/admin/resources/1", { price: 5, name: "Other name" }), 400);
await expectStatus("unknown department is 404", call("admin", "PATCH", "/api/admin/departments/99", { name: "Whatever" }), 404);
await expectStatus("unknown resource is 404", call("admin", "PATCH", "/api/admin/resources/99", { active: false }), 404);
check("refused names changed nothing", snapshot() === before && audits.length === 0);

let r = await expectStatus("admin adds a department", call("admin", "POST", "/api/admin/departments", { name: "  Career   Center " }), 201);
check("name tidied, logged", r.data.name === "Career Center" && departments.at(-1).name === "Career Center" && lastAudit().action === "department.add" &&
  lastAudit().detail === 'admin1: added the department "Career Center"', lastAudit());
await expectStatus("same name in other case refused", call("admin", "POST", "/api/admin/departments", { name: "career center" }), 409);
r = await expectStatus("admin adds a resource with a cost", call("admin", "POST", "/api/admin/resources", { name: "Bus pass", price: "2.50" }), 201);
check("resource saved with its cost, logged", resources.at(-1).price === 2.5 && lastAudit().detail === 'admin1: added the resource "Bus pass" at $2.50 per use', lastAudit());
r = await call(null, "GET", "/api/catalog");
check("new records appear in the public lists", r.data.departments.includes("Career Center") && r.data.resources.includes("Bus pass"), r.data);

// ---------- 3. rename ----------
r = await report("admin");
const spentBefore = r.data.finance.totalSpent;
r = await expectStatus("admin renames Department 1", call("admin", "PATCH", "/api/admin/departments/1", { name: "Counseling Center" }), 200);
check("rename answer", r.data.name === "Counseling Center" && r.data.renamedFrom === "Department 1", r.data);
check("accounts, documents and budgets moved", USERS.d1Worker.department === "Counseling Center" && docs[0].department === "Counseling Center" && budgets[0].department === "Counseling Center");
check("rename logged with old and new name and what moved", lastAudit().action === "department.rename" &&
  lastAudit().detail.includes('renamed the department "Department 1" to "Counseling Center"') && lastAudit().detail.includes("moved 1 account, 1 document and 1 budget"), lastAudit());
r = await call(null, "GET", "/api/catalog");
check("public list has the new name, not the old", r.data.departments.includes("Counseling Center") && !r.data.departments.includes("Department 1"), r.data.departments);
r = await call("admin", "GET", "/api/admin/catalog");
check("admin catalog shows the old name as an alias", r.data.departments.find((d) => d.id === 1)?.aliases.join() === "Department 1", r.data.departments);

r = await report("admin");
check("old uploads count under the new name", dept(r, "Counseling Center")?.uses === 3 && !dept(r, "Department 1"), r.data.byDepartment);
check("nothing fell into Other", !r.data.unlisted.departments.length && !r.data.byDepartment.some((d) => d.name.startsWith("Other")), r.data.unlisted);
check("money unchanged by a rename", r.data.finance.totalSpent === spentBefore, [r.data.finance.totalSpent, spentBefore]);
check("CSV table uses the new name", r.data.table.some((x) => x.department === "Counseling Center") && !r.data.table.some((x) => x.department === "Department 1"), r.data.table);
r = await expectStatus("report filter by the old name finds the new one", report("admin", "?department=Department%201"), 200);
check("filtered by old name = the renamed department's numbers", r.data.totals.uses === 3 && r.data.filters.department === "Counseling Center", r.data.filters);

// department scope after a rename
r = await report("d1Worker");
check("worker in the renamed department sees all of its rows", r.data.totals.uses === 3 && r.data.table.every((x) => x.department === "Counseling Center"), r.data.totals);
r = await report("d2Worker");
check("other worker still sees only their own department", r.data.totals.uses === 1 && r.data.table.every((x) => x.department === "Department 2"), r.data.table);
await expectStatus("other worker can't filter to the renamed department by its old name", report("d2Worker", "?department=Department%201"), 403);
r = await expectStatus("admin reads budgets after the rename", call("admin", "GET", "/api/budgets"), 200);
check("budget moved with the department", r.data.departments.includes("Counseling Center") && !r.data.departments.includes("Department 1") && r.data.budgets.some((b) => b.department === "Counseling Center" && b.amount === 100), r.data);

// upload checks after a rename
r = await expectStatus("upload whose rows use the old name is accepted", upload("admin", "Counseling Center", [["Ann Lee", "AB1234", "Resource 1", "Department 1", "2026-11-09"]]), 201);
await expectStatus("upload whose rows name another department is still refused", upload("admin", "Counseling Center", [["Ann Lee", "AB1234", "Resource 1", "Department 2", "2026-11-09"]]), 400);
r = await expectStatus("upload picking the old name is filed under the new one", upload("admin", "Department 1", [["Ann Lee", "AB1234", "Resource 1", "", "2026-11-09"]]), 201);
check("stored department is the current name", uploads.at(-1).department === "Counseling Center", uploads.at(-1).department);
r = await expectStatus("worker uploads to their renamed department", upload("d1Worker", "", [["Ann Lee", "AB1234", "Resource 1", "Department 1", "2026-11-09"]]), 201);
check("worker's upload stored under the new name", uploads.at(-1).department === "Counseling Center");
await expectStatus("worker still can't upload to another department", upload("d1Worker", "Department 2", [["Ann Lee", "AB1234", "Resource 1", "", "2026-11-09"]]), 403);

// name clashes and renaming back
await expectStatus("a department can't take another's old name", call("admin", "PATCH", "/api/admin/departments/2", { name: "department 1" }), 409);
await expectStatus("a department can't take a current name", call("admin", "PATCH", "/api/admin/departments/2", { name: "Retriever Care" }), 409);
await expectStatus("adding a department with an old name is refused", call("admin", "POST", "/api/admin/departments", { name: "Department 1" }), 409);
r = await expectStatus("renaming back to its own old name is allowed", call("admin", "PATCH", "/api/admin/departments/1", { name: "Department 1" }), 200);
check("renamed back: alias swapped", aliases.filter((a) => a.kind === "department").map((a) => a.name).join() === "Counseling Center" && USERS.d1Worker.department === "Department 1", aliases);
r = await report("admin");
check("after renaming back, data is under Department 1 again", dept(r, "Department 1")?.uses === 3, r.data.byDepartment);
await expectStatus("rename forward again", call("admin", "PATCH", "/api/admin/departments/1", { name: "Counseling Center" }), 200);
const auditCount = audits.length;
r = await expectStatus("renaming to the same name changes nothing", call("admin", "PATCH", "/api/admin/departments/1", { name: "Counseling Center" }), 200);
check("same-name rename isn't logged", audits.length === auditCount && r.data.renamedFrom === null);

// resource rename
r = await expectStatus("admin renames Resource 1", call("admin", "PATCH", "/api/admin/resources/1", { name: "Snack pack" }), 200);
check("resource rename logged", lastAudit().action === "resource.rename" && lastAudit().detail.includes('"Resource 1" to "Snack pack"'), lastAudit());
r = await report("admin");
const snack = r.data.finance.byResource.find((x) => x.name === "Snack pack");
check("old resource cells count under the new name at its cost", snack?.uses === 2 && snack.value === 5 && snack.spent === 10, r.data.finance.byResource);
check("money unchanged by a resource rename", r.data.finance.totalSpent === spentBefore);
check("old resource name isn't flagged as unlisted", !r.data.unlisted.resources.length, r.data.unlisted);
r = await expectStatus("manual entry with the old resource name", call("admin", "POST", "/api/entries",
  { studentName: "Ann Lee", studentCode: "AB1234", department: "Counseling Center", resource: "Resource 1", date: "2026-11-10" }), 201);
check("manual entry saved under the current resource name", entries.at(-1).resource === "Snack pack", entries.at(-1));
r = await expectStatus("upload with the old resource name", upload("admin", "Counseling Center", [["Ann Lee", "AB1234", "Resource 1", "", "2026-11-09"]]), 201);
check("no 'not on the list' warning for an old resource name", !uploads.at(-1).warnings.some((w) => w.includes("Resource 1")), uploads.at(-1).warnings);
const catalogForWarnings = { resources: ["Snack pack"], departments: [], aliases: { resource: { "resource 1": "Snack pack" }, department: {} } };
check("unlistedWarnings knows aliases", unlistedWarnings(formatTable({ title: "T", columns: ["Resource"], rows: [["Resource 1"], ["Mystery"]] }), catalogForWarnings).join().includes('"Mystery"') &&
  !unlistedWarnings(formatTable({ title: "T", columns: ["Resource"], rows: [["Resource 1"]] }), catalogForWarnings).length);

// a rename the database refuses part-way (it rolls back) is a clear 409, not a 500
const realRename = repo.renameCatalogItem;
repo.renameCatalogItem = async () => { throw Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" }); };
await expectStatus("rename refused by the database is a 409", call("admin", "PATCH", "/api/admin/departments/1", { name: "Ghost Dept" }), 409);
repo.renameCatalogItem = realRename;

// ---------- 4. deactivate ----------
r = await expectStatus("admin deactivates Department 2", call("admin", "PATCH", "/api/admin/departments/2", { active: false }), 200);
check("deactivation logged", lastAudit().action === "department.deactivate" && lastAudit().detail.includes('"Department 2"'), lastAudit());
r = await call(null, "GET", "/api/catalog");
check("deactivated department left out of the public list", !r.data.departments.includes("Department 2"), r.data.departments);
r = await expectStatus("sign-up to a deactivated department refused", call(null, "POST", "/api/auth/signup",
  { username: "newperson", password: "longpassword1", fullName: "New Person", department: "Department 2" }), 400);
await expectStatus("admin can't add a manual entry to it", call("admin", "POST", "/api/entries",
  { studentName: "Ann Lee", studentCode: "AB1234", department: "Department 2", resource: "Resource 2" }), 400);
await expectStatus("its worker can't add a manual entry", call("d2Worker", "POST", "/api/entries", { studentName: "Ann Lee", studentCode: "AB1234", resource: "Resource 2" }), 403);
await expectStatus("upload to it refused", upload("admin", "Department 2", [["Ann Lee", "AB1234", "Resource 2", "", "2026-11-09"]]), 400);
await expectStatus("admin can't assign someone to it", call("admin", "PATCH", "/api/users/head1", { department: "Department 2" }), 400);
check("refused assignment left the head's department alone", USERS.head.department === "Retriever Care", USERS.head);
r = await report("admin");
check("its past data still counts", dept(r, "Department 2")?.uses === 1 && r.data.finance.byDepartment.find((d) => d.name === "Department 2")?.spent === 6, r.data.byDepartment);
r = await report("d2Worker");
check("its worker still sees their past data", r.data.totals.uses === 1, r.data.totals);
await expectStatus("deactivated department's budget still readable by an admin", call("admin", "GET", "/api/budgets"), 200);
r = await report("admin");
check("active department with no uses still listed", !!dept(r, "Career Center"), r.data.byDepartment.map((d) => d.name));
await expectStatus("deactivate the unused Career Center", call("admin", "PATCH", "/api/admin/departments/4", { active: false }), 200);
r = await report("admin");
check("deactivated department with no uses is left out of reports", !dept(r, "Career Center"), r.data.byDepartment.map((d) => d.name));

r = await expectStatus("admin deactivates Resource 2", call("admin", "PATCH", "/api/admin/resources/2", { active: false }), 200);
await expectStatus("manual entry with a deactivated resource refused", call("admin", "POST", "/api/entries",
  { studentName: "Ann Lee", studentCode: "AB1234", department: "Counseling Center", resource: "Resource 2" }), 400);
r = await report("admin");
const r2 = r.data.finance.byResource.find((x) => x.name === "Resource 2");
check("deactivated resource's past uses still cost money", r2?.uses === 2 && r2.spent === 12, r.data.finance.byResource);
check("money total unchanged by deactivating", r.data.finance.totalSpent === spentBefore, [r.data.finance.totalSpent, spentBefore]);
await expectStatus("deactivate unused Bus pass", call("admin", "PATCH", "/api/admin/resources/4", { active: false }), 200);
r = await report("admin");
check("deactivated resource with no uses is left out of prices and lists", !r.data.finance.prices.some((p) => p.name === "Bus pass") && !r.data.byResource.some((x) => x.name === "Bus pass"), r.data.finance.prices);
r = await call(null, "GET", "/api/catalog");
check("deactivated resources left out of the public list", !r.data.resources.includes("Resource 2") && !r.data.resources.includes("Bus pass") && r.data.resources.includes("Snack pack"), r.data.resources);

// the last active one can't be deactivated
await expectStatus("deactivate Retriever Care (one active left after)", call("admin", "PATCH", "/api/admin/departments/3", { active: false }), 200);
await expectStatus("the last active department can't be deactivated", call("admin", "PATCH", "/api/admin/departments/1", { active: false }), 409);
await expectStatus("deactivate Pantry visit", call("admin", "PATCH", "/api/admin/resources/3", { active: false }), 200);
await expectStatus("the last active resource can't be deactivated", call("admin", "PATCH", "/api/admin/resources/1", { active: false }), 409);
r = await expectStatus("reactivate Department 2", call("admin", "PATCH", "/api/admin/departments/2", { active: true }), 200);
check("reactivation logged and listed again", lastAudit().action === "department.reactivate" && (await call(null, "GET", "/api/catalog")).data.departments.includes("Department 2"));
const n = audits.length;
await expectStatus("reactivating an active department changes nothing", call("admin", "PATCH", "/api/admin/departments/2", { active: true }), 200);
check("no-op (re)activation isn't logged", audits.length === n);

// ---------- 5. the activity log ----------
const actions = new Set(audits.map((a) => a.action));
check("every kind of change was logged", ["department.add", "resource.add", "department.rename", "resource.rename", "department.deactivate",
  "resource.deactivate", "department.reactivate"].every((a) => actions.has(a)), [...actions]);
check("every catalog entry names the admin", audits.filter((a) => /^(department|resource)\./.test(a.action)).every((a) => a.userId === 1 && a.detail.startsWith("admin1: ")));

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
