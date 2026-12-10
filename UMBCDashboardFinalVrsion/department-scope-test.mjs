// Department scoping and upload department checks: runs the real API (createApp) against an in-memory
// fake repo, so it needs no database and changes nothing. Run with: node department-scope-test.mjs
// (The SQL behind the fake's department filters is tested against a real database by npm run test:db.)
//   1. A department worker only gets their own department's data from /api/dashboard, /api/documents,
//      /api/students, /api/students/:id/documents and /api/tables/:id/series. Admins and heads see all.
//   2. An upload whose Department column names a different department than the one picked is refused;
//      blank cells or no Department column are fine, and reports count those rows under the picked one.
//   3. (API side) a manual entry that times out waiting for its lock answers 503, not 500.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { buildReport } from "./server/reports.js";

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const USERS = {
  admin1: { id: 1, name: "admin1", role: "admin", department: null },
  head1: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  careWorker: { id: 3, name: "careWorker", role: "department_worker", department: "Retriever Care" },
  essWorker: { id: 4, name: "essWorker", role: "department_worker", department: "retriever essentials" }, // case differs on purpose
  noDept: { id: 5, name: "noDept", role: "department_worker", department: null },
  oldguest: { id: 6, name: "oldguest", role: "guest", department: "Retriever Care" }, // a guest has no access
};

// Document 1 (Care, table 10) and document 2 (Essentials, table 20). Student 3 is in both.
const DOCS = [
  { id: 1, name: "care.csv", file_type: "csv", department: "Retriever Care", size_bytes: 1, warnings: "[]", student_count: 2, uploaded_at: "2026-11-10 10:00:00", table_count: 1, row_count: 2 },
  { id: 2, name: "essentials.csv", file_type: "csv", department: "Retriever Essentials", size_bytes: 1, warnings: "[]", student_count: 2, uploaded_at: "2026-11-11 10:00:00", table_count: 1, row_count: 5 },
];
const STUDENTS = [
  { id: 1, name: "Ann Lee", code: "AB1234", gpa: 3.1, docs: [1] },
  { id: 2, name: "Bo Kim", code: "CD5678", gpa: 2.8, docs: [2] },
  { id: 3, name: "Cy Day", code: "EF9012", gpa: 3.6, docs: [1, 2] },
];
const TABLE_DEPT = { 10: "Retriever Care", 20: "Retriever Essentials" };
const COLS = [{ col_index: 0, name: "Resource", type: "text" }, { col_index: 1, name: "Visits", type: "number" }];
const ROWS = { 10: [["Wellbeing check-in", 2], ["Care coordination meeting", 1]], 20: [["Pantry visit", 7], ["Grocery bag", 3]] };
const inDept = (docId, dept) => dept === null || DOCS.find((d) => d.id === docId).department.toLowerCase() === dept.toLowerCase();

const calls = { listDocuments: [], listStudents: [], listStudentDocuments: [] };
const inserted = [];
let lockTimeout = false;
const repo = {
  findSession: async (h) => Object.values(USERS).find((u) => hashToken(`t-${u.name}`) === h) || null,
  countUsers: async () => 6,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => ["Wellbeing check-in", "Care coordination meeting", "Pantry visit", "Grocery bag"].map((name, i) => ({ id: i + 1, name, price: 10 })),
  listGpas: async () => [],
  // Same meaning as the SQL in server/repo.js: department null = all; otherwise that department only.
  listDocuments: async (dept = null) => (calls.listDocuments.push(dept), DOCS.filter((d) => inDept(d.id, dept))),
  listStudents: async (dept = null) => {
    calls.listStudents.push(dept);
    return STUDENTS.map((s) => ({ ...s, n: s.docs.filter((id) => inDept(id, dept)).length }))
      .filter((s) => dept === null || s.n > 0)
      .map((s) => ({ id: s.id, name: s.name, code: s.code, gpa: s.gpa, document_count: s.n, created_at: "2026-11-01 09:00:00", last_upload_at: "2026-11-11 10:00:00" }));
  },
  listStudentDocuments: async (id, dept = null) => {
    calls.listStudentDocuments.push(dept);
    return (STUDENTS.find((s) => s.id === id)?.docs || []).filter((d) => inDept(d, dept)).map((d) => ({ id: d, name: DOCS[d - 1].name, file_type: "csv", uploaded_at: DOCS[d - 1].uploaded_at }));
  },
  listTableDepartments: async () => Object.entries(TABLE_DEPT).map(([table_id, department]) => ({ table_id: Number(table_id), department })),
  getColumns: async (t) => (ROWS[t] ? COLS.map((c) => ({ ...c, unit: null })) : []),
  series: async (t, x, y) => ROWS[t].map((r, i) => ({ label: r[x], value: r[y], first_row: i })),
  insertDocument: async (doc) => (inserted.push(doc), 100 + inserted.length),
  addManualEntry: async () => {
    if (lockTimeout) throw Object.assign(new Error("Timed out waiting for the manual_entries lock."), { code: "LOCK_TIMEOUT" });
    return { newStudent: false, documentId: 9 };
  },
  addAudit: async () => {},
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function call(who, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { cookie: `sid=t-${who}`, ...(method === "GET" ? {} : { "content-type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
}
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`}`);
}
const ids = (list) => JSON.stringify(list.map((x) => x.id).sort());

// ---------- 1. workers: own department only ----------
for (const who of ["careWorker"]) {
  let r = await call(who, "GET", "/api/dashboard");
  check(`${who}: dashboard counts only Retriever Care`, r.status === 200 && r.data.summary.documents === 1 && r.data.summary.rows === 2 && ids(r.data.recent) === "[1]", r.data);
  r = await call(who, "GET", "/api/documents");
  check(`${who}: documents list is Retriever Care only`, r.status === 200 && ids(r.data.documents) === "[1]", r.data);
  r = await call(who, "GET", "/api/students");
  check(`${who}: students are the ones in Retriever Care documents`, r.status === 200 && ids(r.data.students) === "[1,3]", r.data);
  check(`${who}: a shared student's document count only counts Retriever Care`, r.data.students.find((s) => s.id === 3)?.documentCount === 1, r.data);
  check(`${who}: names and codes still redacted`, r.data.students.every((s) => s.name === "[Redacted]" && s.code === "[Redacted]"), r.data);
  r = await call(who, "GET", "/api/students/3/documents");
  check(`${who}: a shared student's documents are Retriever Care only`, r.status === 200 && ids(r.data.documents) === "[1]", r.data);
  r = await call(who, "GET", "/api/students/2/documents");
  check(`${who}: an Essentials-only student has no documents to show`, r.status === 200 && r.data.documents.length === 0, r.data);
  r = await call(who, "GET", "/api/tables/20/series?kind=bar&x=0&y=1");
  check(`${who}: charting an Essentials table is 404 with no numbers`, r.status === 404 && !/Pantry|Grocery|\b7\b/.test(r.text), `${r.status} ${r.text}`);
  r = await call(who, "GET", "/api/tables/10/series?kind=bar&x=0&y=1");
  check(`${who}: charting their own table still works`, r.status === 200 && JSON.stringify(r.data.series[0].values) === "[2,1]", r.data);
  r = await call(who, "GET", "/api/tables/999/series?kind=bar&x=0&y=1");
  check(`${who}: a table that doesn't exist is the same 404`, r.status === 404, `${r.status} ${r.text}`);
}

// A guest isn't part of the organization: nothing from any of these.
for (const path of ["/api/dashboard", "/api/documents", "/api/students", "/api/tables/10/series?kind=bar&x=0&y=1", "/api/reports/resources"]) {
  const g = await call("oldguest", "GET", path);
  check(`guest can't read ${path}`, g.status === 403, `${g.status} ${g.text}`);
}

// Department names match ignoring case, as elsewhere in the API.
let r = await call("essWorker", "GET", "/api/tables/20/series?kind=bar&x=0&y=1");
check("Essentials worker (department typed in lower case) can chart their own table", r.status === 200, `${r.status} ${r.text}`);
r = await call("essWorker", "GET", "/api/tables/10/series?kind=bar&x=0&y=1");
check("Essentials worker can't chart the Care table", r.status === 404, `${r.status} ${r.text}`);

// A worker whose account has no department sees nothing (not everything).
r = await call("noDept", "GET", "/api/dashboard");
check("worker with no department: empty dashboard", r.status === 200 && r.data.summary.documents === 0 && r.data.recent.length === 0, r.data);
r = await call("noDept", "GET", "/api/documents");
check("worker with no department: no documents", r.status === 200 && r.data.documents.length === 0, r.data);
r = await call("noDept", "GET", "/api/students");
check("worker with no department: no students", r.status === 200 && r.data.students.length === 0, r.data);
r = await call("noDept", "GET", "/api/students/3/documents");
check("worker with no department: no student documents", r.status === 200 && r.data.documents.length === 0, r.data);
r = await call("noDept", "GET", "/api/tables/10/series?kind=bar&x=0&y=1");
check("worker with no department: can't chart any table", r.status === 404, `${r.status} ${r.text}`);

// Admins and heads: unchanged, every department.
for (const who of ["admin1", "head1"]) {
  for (const k of Object.keys(calls)) calls[k] = [];
  r = await call(who, "GET", "/api/dashboard");
  check(`${who}: dashboard counts every department`, r.status === 200 && r.data.summary.documents === 2 && r.data.summary.rows === 7, r.data);
  r = await call(who, "GET", "/api/documents");
  check(`${who}: documents list has every department`, r.status === 200 && ids(r.data.documents) === "[1,2]", r.data);
  r = await call(who, "GET", "/api/students");
  check(`${who}: every student, with real names and full counts`, ids(r.data.students) === "[1,2,3]" && r.data.students.find((s) => s.id === 3).documentCount === 2 && r.text.includes("Bo Kim"), r.data);
  r = await call(who, "GET", "/api/students/3/documents");
  check(`${who}: a shared student's documents from both departments`, ids(r.data.documents) === "[1,2]", r.data);
  r = await call(who, "GET", "/api/tables/20/series?kind=bar&x=0&y=1");
  check(`${who}: can chart any department's table`, r.status === 200 && JSON.stringify(r.data.series[0].values) === "[7,3]", r.data);
  check(`${who}: the repo is asked for every department (no filter)`, Object.values(calls).flat().every((d) => d === null) && Object.values(calls).flat().length === 4, calls);
}

// ---------- 2. upload department must match the Department column ----------
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const upload = (who, department, tables) =>
  call(who, "POST", "/api/documents", {
    name: "u.csv", type: "csv", department, tables,
    students: tables.flatMap((t) => t.rows.map((row) => ({ name: row[0] || "Ann Lee", code: row[1] || "AB1234" }))),
  });
const row = (dept, n = 1) => [`Student ${n}`, `ST${String(n).padStart(4, "0")}`, "Wellbeing check-in", dept, "2026-11-20"];

for (const who of ["admin1", "head1", "careWorker"]) {
  const before = inserted.length;
  r = await upload(who, "Retriever Care", [{ title: "Sheet1", columns, rows: [row("Retriever Care", 1), row("Retriever Essentials", 2), row("Retriever Care", 3)] }]);
  check(`${who}: upload to Care with an Essentials row is refused (400)`, r.status === 400 && /Retriever Care/.test(r.data?.error) && /row 2 \("Retriever Essentials"\)/.test(r.data?.error), `${r.status} ${r.text}`);
  check(`${who}: nothing is saved when refused`, inserted.length === before, inserted.length);
}
r = await upload("admin1", "Retriever Care", [
  { title: "Sheet1", columns, rows: [row("Retriever Care", 1)] },
  { title: "Sheet2", columns, rows: [row("Retriever Care", 2), row("Department 1", 3), row("Department 2", 4), row("Retriever Essentials", 5), row("Not a dept", 6)] },
]);
check("a mismatch in a second sheet is found, with the sheet and row named and the count given", r.status === 400 && /Sheet2 row 2 \("Department 1"\)/.test(r.data?.error) && /4 rows name/.test(r.data?.error) && /…/.test(r.data?.error), `${r.status} ${r.text}`);
r = await upload("admin1", "Retriever Care", [{ title: "Sheet1", columns: ["Student Name", "Student Code", "Resource", "Dept", "Date"], rows: [row("Department 2", 1)] }]);
check('a "Dept" column is checked too', r.status === 400, `${r.status} ${r.text}`);

let before = inserted.length;
r = await upload("admin1", "Retriever Care", [{ title: "Sheet1", columns, rows: [row("  retriever   CARE ", 1), row("Retriever Care", 2)] }]);
check("capitals and extra spaces don't count as a different department", r.status === 201 && inserted.length === before + 1, `${r.status} ${r.text}`);
r = await upload("admin1", "Retriever Care", [{ title: "Sheet1", columns, rows: [row("", 1), row("   ", 2), row("Retriever Care", 3)] }]);
check("blank Department cells are accepted", r.status === 201, `${r.status} ${r.text}`);
r = await upload("careWorker", "", [{ title: "Sheet1", columns: ["Student Name", "Student Code", "Resource", "Date"], rows: [["Student 7", "ST0007", "Wellbeing check-in", "2026-11-20"]] }]);
check("no Department column is accepted (worker: their own department)", r.status === 201 && inserted.at(-1).department === "Retriever Care", `${r.status} ${r.text}`);
r = await upload("essWorker", "Retriever Essentials", [{ title: "Sheet1", columns, rows: [row("Retriever Essentials", 8)] }]);
check("a matching upload still works for a worker", r.status === 201, `${r.status} ${r.text}`);

// Reports: rows with a blank Department cell, or in a table with no Department column, count under
// the department the file was uploaded to (for admins and for that department's workers).
const reportColumns = [
  { table_id: 1, col_index: 0, name: "Resource" }, { table_id: 1, col_index: 1, name: "Department" }, // blank cells
  { table_id: 2, col_index: 0, name: "Resource" }, // no Department column
  { table_id: 3, col_index: 0, name: "Resource" }, { table_id: 3, col_index: 1, name: "Department" }, // filled in
];
const cells = {
  1: [["Wellbeing check-in", ""], ["Wellbeing check-in", "  "]],
  2: [["Pantry visit"], ["Grocery bag"], ["Pantry visit"]],
  3: [["Wellbeing check-in", "Retriever Care"]],
};
const fetchCells = async (t, cols) => cells[t].flatMap((r, ri) => cols.map((c) => ({ row_index: ri, col_index: c, value_text: r[c] ?? "", value_date: null })));
const catalog = { resources: ["Wellbeing check-in", "Pantry visit", "Grocery bag"], departments: DEPTS, values: {} };
const tableDepartments = new Map([[1, "Retriever Care"], [2, "Retriever Essentials"], [3, "Retriever Care"]]);
const uses = (rep, name) => rep.byDepartment.find((d) => d.name === name)?.uses;
let rep = await buildReport(reportColumns, fetchCells, catalog, {}, { tableDepartments });
check("report: blank cells and missing column count under the upload's department", uses(rep, "Retriever Care") === 3 && uses(rep, "Retriever Essentials") === 3 && rep.totals.uses === 6, rep.byDepartment);
rep = await buildReport(reportColumns, fetchCells, catalog, {}, { tableDepartments, scopeDepartment: "Retriever Essentials", limitToScope: true });
check("report: the Essentials worker sees the 3 rows from the Essentials file with no Department column", rep.totals.uses === 3, rep.totals);
rep = await buildReport(reportColumns, fetchCells, catalog, {}, { tableDepartments, filter: { department: "Retriever Care" } });
check("report: a department filter includes the rows with blank cells", rep.totals.uses === 3, rep.totals);

// ---------- 3. manual entry lock timeout -> 503 ----------
const entry = { studentName: "Ann Lee", studentCode: "AB1234", resource: "Wellbeing check-in", department: "Retriever Care", date: "2026-11-20" };
r = await call("admin1", "POST", "/api/entries", entry);
check("manual entry saves normally", r.status === 201, `${r.status} ${r.text}`);
lockTimeout = true;
r = await call("admin1", "POST", "/api/entries", entry);
check("a manual entry that can't get the lock answers 503 with a try-again message", r.status === 503 && /Try again/.test(r.data?.error), `${r.status} ${r.text}`);
lockTimeout = false;

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
