// Student names and codes are visible only to admins and department heads. Runs the real API
// (createApp) against an in-memory fake repo seeded with known names and codes, calls every route as
// each role, and checks that no worker response contains any of them. No database needed.
// Run with: node student-identity-test.mjs
import fs from "node:fs";
import http from "node:http";
import { createApp, canSeeStudentIdentity } from "./server/app.js";
import { hashToken } from "./server/auth.js";

// Everything that identifies a student, and must never reach a worker.
const STUDENTS = [
  { id: 1, name: "Ann Lee", code: "AB1234", gpa: 3.4 },
  { id: 2, name: "Bo Kim", code: "CD5678", gpa: 2.9 },
  { id: 3, name: "Cy Day", code: "EF9012", gpa: 3.8 },
];
const OLD_IDS = ["54321", "67890"]; // a numeric "Student ID" column (charts could show it as values)
const FIRST_LAST = ["Dana", "Quill"]; // a table with First Name / Last Name columns
const SECRETS = [...STUDENTS.flatMap((s) => [s.name, s.code]), ...OLD_IDS, ...FIRST_LAST, "Ann_Lee_intake"];

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const USERS = {
  admin1: { id: 1, name: "admin1", role: "admin", department: null },
  head1: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  worker1: { id: 3, name: "worker1", role: "department_worker", department: "Retriever Care" },
  oldguest: { id: 4, name: "oldguest", role: "guest", department: "Retriever Care" }, // legacy -> worker
};

// Table 10 (document 1, Retriever Care): the usual usage columns plus a numeric Student ID.
const T10 = {
  columns: [
    { col_index: 0, name: "Student Name", type: "text" },
    { col_index: 1, name: "Student Code", type: "text" },
    { col_index: 2, name: "Resource", type: "text" },
    { col_index: 3, name: "Department", type: "text" },
    { col_index: 4, name: "Date", type: "date" },
    { col_index: 5, name: "Student ID", type: "number" },
    { col_index: 6, name: "Visits", type: "number" },
  ],
  rows: [
    ["Ann Lee", "AB1234", "Wellbeing check-in", "Retriever Care", "2026-11-02", "54321", "2"],
    ["Bo Kim", "CD5678", "Care coordination meeting", "Retriever Care", "2026-11-03", "67890", "1"],
    ["Ann Lee", "AB1234", "Wellbeing check-in", "Retriever Care", "2026-11-09", "54321", "3"],
  ],
};
// Table 11 (document 1): first and last names in separate columns.
const T11 = {
  columns: [
    { col_index: 0, name: "First Name", type: "text" },
    { col_index: 1, name: "Last Name", type: "text" },
    { col_index: 2, name: "Hours", type: "number" },
  ],
  rows: [["Dana", "Quill", "4"]],
};
const TABLES = { 10: T10, 11: T11 };
const DOCS = [
  {
    id: 1, name: "Ann_Lee_intake.csv", file_type: "csv", department: "Retriever Care", size_bytes: 100,
    warnings: JSON.stringify(["Sheet1: 1 row was skipped because the code wasn't 2 letters followed by 4 numbers, e.g. row 4 (Cy Day, EF9012)."]),
    student_name: "Cy Day", student_code: "EF9012", student_count: 3, uploaded_by: "head1", uploaded_at: "2026-11-10 10:00:00",
    table_count: 2, row_count: 4,
  },
];

const repo = {
  findSession: async (h) => Object.values(USERS).find((u) => hashToken(`t-${u.name}`) === h) || null,
  ping: async () => {},
  countUsers: async () => 4,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [{ id: 1, name: "Wellbeing check-in", price: 25 }, { id: 2, name: "Care coordination meeting", price: 40 }],
  listGpas: async () => STUDENTS.map((s) => ({ name_key: s.name.toLowerCase(), code: s.code, gpa: s.gpa })),
  listStudents: async () => STUDENTS.map((s) => ({ ...s, document_count: 1, created_at: "2026-11-01 09:00:00", last_upload_at: "2026-11-10 10:00:00" })),
  listStudentDocuments: async () => DOCS.map((d) => ({ id: d.id, name: d.name, file_type: d.file_type, uploaded_at: d.uploaded_at })),
  listDocuments: async () => DOCS,
  getDocument: async (id) => DOCS.find((d) => d.id === id) || null,
  listTables: async (docId) => (docId === 1 ? [{ id: 10, title: "Sheet1", row_count: 3, warnings: '["row 2 (Bo Kim, CD5678) looks odd"]' }, { id: 11, title: "Sheet2", row_count: 1, warnings: "[]" }] : []),
  getColumns: async (t) => (TABLES[t]?.columns || []).map((c) => ({ ...c, unit: null })),
  getRows: async (t) => TABLES[t].rows.map((r) => [...r]),
  listDocumentStudents: async () => STUDENTS.map(({ id, name, code }) => ({ id, name, code })),
  getRaw: async () => [{ label: "File", ms: 0, text: "Student Name,Student Code\nAnn Lee,AB1234" }],
  series: async (t, x, y) => TABLES[t].rows.map((r, i) => ({ label: r[x], value: Number(r[y]), first_row: i })),
  points: async (t, x, y, label) => TABLES[t].rows.map((r) => ({ x: Number(r[x]), y: Number(r[y]), label: label >= 0 ? r[label] : null })),
  listAllColumns: async () => T10.columns.map((c) => ({ table_id: 10, col_index: c.col_index, name: c.name })),
  listCells: async (t, cols) => TABLES[t].rows.flatMap((r, ri) => cols.map((c) => ({ row_index: ri, col_index: c, value_text: r[c], value_date: c === 4 ? r[c] : null }))),
  listTableDepartments: async () => [{ table_id: 10, department: "Retriever Care" }],
  listBudgets: async () => [],
  listAudit: async () => [],
  listUsers: async () => Object.values(USERS),
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (who, path) => {
  const res = await fetch(base + path, { headers: who ? { cookie: `sid=t-${who}` } : {} });
  return { status: res.status, text: await res.text() };
};

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(detail).slice(0, 300)}`}`);
}
const leaks = (text) => SECRETS.filter((s) => text.includes(s));

// Every GET route in server/app.js, with sample ids filled in (read from the source, so a new route is
// tested automatically), plus the chart variants that use name and code columns.
const source = fs.readFileSync(new URL("./server/app.js", import.meta.url), "utf8");
const routes = [...source.matchAll(/\["GET", \/\^(.*?)\$\//g)].map(([, p]) =>
  p.replace(/\\\//g, "/").replace(/\(\\d\+\)/g, (m, off, str) => (str.slice(0, off).includes("tables") ? "10" : "1")));
const paths = [
  ...routes,
  "/api/tables/10/series?kind=bar&x=0&y=6",              // labels from Student Name
  "/api/tables/10/series?kind=bar&x=1&y=6&agg=sum",      // labels from Student Code, combined
  "/api/tables/10/series?kind=scatter&x=6&y=6&label=0",  // point labels from Student Name
  "/api/tables/11/series?kind=bar&x=0&y=2",              // labels from First Name
  "/api/reports/resources?department=Retriever%20Care",
];

// ---------- workers: nothing identifying, anywhere ----------
for (const who of ["worker1", "oldguest"]) {
  for (const path of paths) {
    const r = await get(who, path);
    check(`${who} GET ${path} (${r.status}) has no names or codes`, leaks(r.text).length === 0, `leaked ${leaks(r.text).join(", ")}: ${r.text}`);
  }
}
let r = await get("worker1", "/api/tables/10/series?kind=bar&x=2&y=5");
check("worker can't chart the numeric Student ID column as values", r.status === 403 && leaks(r.text).length === 0, `${r.status} ${r.text}`);
r = await get("worker1", "/api/tables/10/series?kind=scatter&x=5&y=6");
check("worker can't use Student ID as a scatter X axis", r.status === 403, `${r.status} ${r.text}`);

// The pages still work for workers: real data, just "[Redacted]" where a person would be.
r = await get("worker1", "/api/students");
let data = JSON.parse(r.text);
check("worker: Students page gets every row, name and code redacted", r.status === 200 && data.students.length === 3 && data.students.every((s) => s.name === "[Redacted]" && s.code === "[Redacted]"), r.text);
check("worker: GPAs and counts still come through", data.students.every((s) => typeof s.gpa === "number" && s.documentCount === 1), r.text);
r = await get("worker1", "/api/documents/1");
data = JSON.parse(r.text);
const t10 = data.tables.find((t) => t.id === 10);
check("worker: name, code and Student ID cells are redacted", t10.rows.every((row) => row[0] === "[Redacted]" && row[1] === "[Redacted]" && row[5] === "[Redacted]"), JSON.stringify(t10.rows));
check("worker: other cells are untouched", t10.rows[0][2] === "Wellbeing check-in" && t10.rows[0][3] === "Retriever Care" && t10.rows[0][4] === "2026-11-02" && t10.rows[0][6] === "2", JSON.stringify(t10.rows[0]));
check("worker: First Name / Last Name cells are redacted", JSON.stringify(data.tables.find((t) => t.id === 11).rows) === '[["[Redacted]","[Redacted]","4"]]', JSON.stringify(data.tables[1]));
check("worker: document name, typed-in student and students list redacted",
  data.name === "[Redacted]" && data.studentName === "[Redacted]" && data.studentCode === "[Redacted]" && data.students.every((s) => s.name === "[Redacted]" && s.code === "[Redacted]"), r.text);
check("worker: quoted rows in warnings are redacted, the rest kept", /row 4 \(\[Redacted\]\)/.test(r.text) && /row 2 \(\[Redacted\]\) looks odd/.test(r.text), r.text);
r = await get("worker1", "/api/tables/10/series?kind=bar&x=0&y=6");
data = JSON.parse(r.text);
check("worker: chart labels from a name column are redacted, values kept", data.labels.every((l) => l === "[Redacted]") && JSON.stringify(data.series[0].values) === "[2,1,3]", r.text);
r = await get("worker1", "/api/reports/resources");
data = JSON.parse(r.text);
check("worker: report student lists keep their counts but not identities",
  data.byResource.some((x) => x.students.length > 0) && data.byResource.every((x) => x.students.every((s) => s.name === "[Redacted]" && s.code === "[Redacted]" && typeof s.uses === "number")), r.text);

// ---------- admins and heads still see everything ----------
for (const who of ["admin1", "head1"]) {
  r = await get(who, "/api/students");
  check(`${who} sees real names and codes on the Students page`, STUDENTS.every((s) => r.text.includes(s.name) && r.text.includes(s.code)), r.text);
  r = await get(who, "/api/documents/1");
  data = JSON.parse(r.text);
  check(`${who} sees real table cells`, data.tables[0].rows[0][0] === "Ann Lee" && data.tables[0].rows[0][5] === "54321" && data.tables[1].rows[0][0] === "Dana", JSON.stringify(data.tables[0].rows[0]));
  check(`${who} sees the document name, student and warnings`, data.name === "Ann_Lee_intake.csv" && data.studentCode === "EF9012" && /row 4 \(Cy Day, EF9012\)/.test(r.text), r.text);
  r = await get(who, "/api/tables/10/series?kind=bar&x=0&y=5");
  check(`${who} can chart names as labels and Student ID as values`, r.status === 200 && JSON.parse(r.text).labels[0] === "Ann Lee", r.text);
  r = await get(who, "/api/reports/resources");
  check(`${who} sees names in the report`, r.text.includes("Ann Lee") && r.text.includes("AB1234"), "missing");
  r = await get(who, "/api/dashboard");
  check(`${who} sees the real file name on the dashboard`, r.status === 200 && r.text.includes("Ann_Lee_intake.csv"), r.text);
}

// ---------- the rule itself ----------
check("only admin and department_head may see identities",
  canSeeStudentIdentity({ role: "admin" }) && canSeeStudentIdentity({ role: "department_head" }) &&
  ![{ role: "department_worker" }, { role: "guest" }, { role: "auditor" }, { role: "" }, {}, null, undefined].some(canSeeStudentIdentity), "rule");
r = await get(null, "/api/public/summary");
check("guest view (no login) has no names or codes", leaks(r.text).length === 0, r.text);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
