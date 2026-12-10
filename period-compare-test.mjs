// This period vs last period: the comparison on the Dashboard and Reports (server/reports.js comparePeriods),
// for weeks (Monday start), months and academic-year quarters (Q1 = Jul-Sep). Pure checks plus the real API
// (createApp) against an in-memory fake repo, so it needs no database. Run with: node period-compare-test.mjs
//   1. Windows: this period so far vs the previous period over the same number of days (capped at its end),
//      plus the previous period in full.
//   2. Numbers: uses, money (current costs), distinct students, change and % change (null with nothing before).
//   3. The API: a worker's comparison is their own department only; department / resource filters apply,
//      the date filter doesn't; no student names; the guest summary doesn't include it.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { comparePeriods } from "./server/reports.js";

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const use = (date, extra = {}) => ({ date, resource: "R1", department: "D1", student: "ann|AB1234", cost: 5, ...extra });

// ---------- 1 + 2. pure ----------
let c = comparePeriods([
  use("2026-11-01"), use("2026-11-15", { student: "bo|CD5678", cost: 2.5 }), use("2026-11-16"), // Nov 16 is after "today"
  use("2026-10-01"), use("2026-10-15"), use("2026-10-16", { student: "cy|EF9012" }), use("2026-10-31"),
  use("2026-09-30"),
], "month", "2026-11-15");
eq("month window: Nov 1-15 vs Oct 1-15", [c.current.from, c.current.to, c.previous.from, c.previous.to, c.current.days, c.previous.days], ["2026-11-01", "2026-11-15", "2026-10-01", "2026-10-15", 15, 15]);
eq("month: uses this vs same days last", [c.totals.uses.current, c.totals.uses.previous, c.totals.uses.change], [2, 2, 0]);
eq("month: money and % change", [c.totals.spent.current, c.totals.spent.previous, c.totals.spent.change, c.totals.spent.pct], [7.5, 10, -2.5, -0.25]);
eq("month: distinct students", [c.totals.students.current, c.totals.students.previous], [2, 1]);
eq("month: previous month in full", c.previousFull, { uses: 4, spent: 20, students: 2 });
eq("month labels", [c.current.label, c.previous.label, c.current.totalDays], ["Nov 2026", "Oct 2026", 30]);

c = comparePeriods([use("2027-02-28"), use("2027-03-01"), use("2027-03-31")], "month", "2027-03-31");
eq("Mar 31 vs February: previous window stops at Feb 28", [c.previous.from, c.previous.to, c.previous.days, c.current.days], ["2027-02-01", "2027-02-28", 28, 31]);
eq("Mar 31: counts", [c.totals.uses.current, c.totals.uses.previous], [2, 1]);

c = comparePeriods([use("2026-11-23"), use("2026-11-26"), use("2026-11-27"), use("2026-11-29"), use("2026-11-30"), use("2026-12-03")], "week", "2026-12-03");
eq("week: Mon Nov 30 - Thu Dec 3 vs Mon Nov 23 - Thu Nov 26", [c.current.from, c.current.to, c.previous.from, c.previous.to], ["2026-11-30", "2026-12-03", "2026-11-23", "2026-11-26"]);
eq("week: counts (Fri and Sun only in the full week)", [c.totals.uses.current, c.totals.uses.previous, c.previousFull.uses], [2, 2, 4]);
eq("week label", c.current.label, "Week of Nov 30, 2026");

c = comparePeriods([use("2026-07-01"), use("2026-08-15"), use("2026-08-16"), use("2026-10-01"), use("2026-11-15")], "quarter", "2026-11-15");
eq("quarter: Q2 day 46 vs Q1 Jul 1 - Aug 15", [c.current.period, c.previous.period, c.previous.from, c.previous.to, c.current.days], ["AY2026-27-Q2", "AY2026-27-Q1", "2026-07-01", "2026-08-15", 46]);
eq("quarter: counts", [c.totals.uses.current, c.totals.uses.previous, c.previousFull.uses], [2, 2, 3]);
c = comparePeriods([use("2026-10-01"), use("2027-01-01")], "quarter", "2027-01-01");
eq("quarter across New Year: Q3 day 1 vs Q2 day 1", [c.current.period, c.previous.period, c.previous.to, c.totals.uses.current, c.totals.uses.previous], ["AY2026-27-Q3", "AY2026-27-Q2", "2026-10-01", 1, 1]);
c = comparePeriods([use("2026-07-01")], "quarter", "2026-07-01");
eq("Q1 compares with last academic year's Q4", [c.current.period, c.previous.period, c.previous.from], ["AY2026-27-Q1", "AY2025-26-Q4", "2026-04-01"]);

c = comparePeriods([use("2026-11-02"), use("2026-11-03", { department: "D2", resource: "R2", cost: 10 })], "month", "2026-11-15");
eq("nothing before: % change is null, change is the full amount", [c.totals.uses.pct, c.totals.uses.change, c.totals.uses.previous], [null, 2, 0]);
eq("by department", c.byDepartment.map((d) => [d.name, d.uses.current, d.spent.current]), [["D1", 1, 5], ["D2", 1, 10]]);
eq("by resource", c.byResource.map((d) => [d.name, d.uses.current]), [["R1", 1], ["R2", 1]]);
c = comparePeriods([], "week", "2026-12-03");
eq("no data: all zeros", [c.totals.uses.current, c.totals.spent.current, c.totals.students.current, c.byDepartment.length], [0, 0, 0, 0]);

// ---------- 3. the API ----------
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", department: null },
  careWorker: { id: 2, name: "careWorker", role: "department_worker", department: "Retriever Care" },
  head: { id: 3, name: "head1", role: "department_head", department: "Retriever Care" },
};
const tokens = Object.fromEntries(Object.keys(USERS).map((k) => [k, `token-${k}`]));
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const rows = [
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-11-02"],
  ["Ann Lee", "AB1234", "Pantry visit", "Retriever Care", "2026-11-10"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Care", "2026-10-05"],
  ["Cy Day", "EF9012", "Resource 1", "Department 1", "2026-11-03"],
  ["Cy Day", "EF9012", "Pantry visit", "Department 1", "2026-10-04"],
  ["Di Fox", "GH3456", "Resource 1", "Department 1", ""], // no date: never compared
];
const prices = { 1: 5, 2: 10 };
const repo = {
  findSession: async (hash) => { const k = Object.keys(tokens).find((x) => hashToken(tokens[x]) === hash); return k ? { ...USERS[k] } : null; },
  countUsers: async () => 3,
  listDepartments: async () => ["Department 1", "Retriever Care"].map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [{ id: 1, name: "Resource 1", price: prices[1] }, { id: 2, name: "Pantry visit", price: prices[2] }],
  listGpas: async () => [],
  listAllColumns: async () => columns.map((name, i) => ({ table_id: 1, col_index: i, name })),
  listCells: async (tableId, cols) => rows.flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 && row[c] ? row[c] : null }))),
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }],
};
const server = http.createServer(createApp({ repo, config: { now: () => new Date(2026, 10, 15, 12), guestView: true } })); // Nov 15 2026
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (who, path) => {
  const res = await fetch(base + path, { headers: who ? { cookie: `sid=${tokens[who]}` } : {} });
  return { status: res.status, data: await res.json().catch(() => null) };
};

let r = await get("admin", "/api/reports/resources");
let m = r.data.comparison?.month;
check("report includes week, month and quarter comparisons", r.status === 200 && ["week", "month", "quarter"].every((t) => r.data.comparison?.[t]), r.data.comparison);
eq("admin month: Nov 1-15 vs Oct 1-15, all departments", [m.totals.uses.current, m.totals.uses.previous], [3, 2]);
eq("admin month money at current costs (5+10+5 vs 5+10)", [m.totals.spent.current, m.totals.spent.previous, m.totals.spent.change], [20, 15, 5]);
eq("admin month students", [m.totals.students.current, m.totals.students.previous], [2, 2]);
eq("admin month by department", m.byDepartment.map((d) => [d.name, d.uses.current, d.uses.previous]), [["Retriever Care", 2, 1], ["Department 1", 1, 1]]);
const q = r.data.comparison.quarter;
eq("admin quarter: Q2 so far vs Q1 same days (none)", [q.current.period, q.totals.uses.current, q.totals.uses.previous, q.totals.uses.pct], ["AY2026-27-Q2", 5, 0, null]);
check("undated use never compared", m.totals.uses.current + m.previousFull.uses === 5);
check("no student names in the comparison", !/Ann Lee|Bo Kim|Cy Day|AB1234/.test(JSON.stringify(r.data.comparison)));

r = await get("careWorker", "/api/reports/resources");
m = r.data.comparison.month;
eq("worker month: own department only", [m.totals.uses.current, m.totals.uses.previous, m.byDepartment.map((d) => d.name)], [2, 1, ["Retriever Care"]]);
eq("worker money is own department only", [m.totals.spent.current, m.totals.spent.previous], [15, 5]);
check("worker comparison has no other department anywhere", !JSON.stringify(r.data.comparison).includes("Department 1"));

r = await get("admin", "/api/reports/resources?department=Department%201");
eq("department filter applies to the comparison", [r.data.comparison.month.totals.uses.current, r.data.comparison.month.byDepartment.map((d) => d.name)], [1, ["Department 1"]]);
r = await get("admin", "/api/reports/resources?resource=Pantry%20visit");
eq("resource filter applies to the comparison", [r.data.comparison.month.totals.uses.current, r.data.comparison.month.totals.uses.previous], [1, 1]);
r = await get("admin", "/api/reports/resources?from=2026-11-01&to=2026-11-05");
eq("date filter doesn't cut the comparison", [r.data.totals.uses, r.data.comparison.month.totals.uses.current], [2, 3]);

prices[2] = 20; // an admin changed Pantry visit's cost
r = await get("head", "/api/reports/resources");
eq("comparison uses the current cost", [r.data.comparison.month.totals.spent.current, r.data.comparison.month.totals.spent.previous], [30, 25]);

r = await get(null, "/api/public/summary");
check("guest summary doesn't include the comparison", r.status === 200 && !("comparison" in r.data), Object.keys(r.data || {}));
r = await get(null, "/api/reports/resources");
check("logged out can't read the report", r.status === 401);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
