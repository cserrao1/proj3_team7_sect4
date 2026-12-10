// Budget periods test: the period rules (server/periods.js), the budget calculations, and the budget API with
// month, quarter and academic-year budgets. Runs the real API (createApp) against an in-memory fake repo, so it
// needs no database and changes nothing. Run with: node budget-periods-test.mjs
// Academic year = Jul 1 - Jun 30; Q1 = Jul-Sep, Q2 = Oct-Dec, Q3 = Jan-Mar, Q4 = Apr-Jun.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { budgetRows, periodOf, periodType, periodRange, previousPeriod, periodLabel, periodDays } from "./server/periods.js";

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ---------- 1. period rules ----------
eq("Jul 1 is Q1 of its academic year", periodOf("quarter", "2026-07-01"), "AY2026-27-Q1");
eq("Sep 30 is still Q1", periodOf("quarter", "2026-09-30"), "AY2026-27-Q1");
eq("Oct 1 starts Q2", periodOf("quarter", "2026-10-01"), "AY2026-27-Q2");
eq("Dec 31 is Q2", periodOf("quarter", "2026-12-31"), "AY2026-27-Q2");
eq("Jan 1 is Q3 of the year that began in July", periodOf("quarter", "2027-01-01"), "AY2026-27-Q3");
eq("Apr 1 is Q4", periodOf("quarter", "2027-04-01"), "AY2026-27-Q4");
eq("Jun 30 is Q4", periodOf("quarter", "2027-06-30"), "AY2026-27-Q4");
eq("Jun 30 ends the academic year", periodOf("year", "2027-06-30"), "AY2026-27");
eq("Jul 1 starts the next academic year", periodOf("year", "2027-07-01"), "AY2027-28");
eq("academic year across a century", periodOf("year", "2099-08-01"), "AY2099-00");
eq("month code", periodOf("month", "2026-11-15"), "2026-11");
eq("week starts on Monday (Thu Dec 3 2026)", periodOf("week", "2026-12-03"), "W2026-11-30");
eq("Sunday belongs to the week before", periodOf("week", "2026-12-06"), "W2026-11-30");
eq("Monday starts a new week", periodOf("week", "2026-12-07"), "W2026-12-07");

eq("periodType month", periodType("2026-11"), "month");
eq("periodType quarter", periodType("AY2026-27-Q3"), "quarter");
eq("periodType year", periodType("AY2026-27"), "year");
eq("periodType week", periodType("W2026-11-30"), "week");
for (const bad of ["2026-13", "2026-00", "AY2026-28", "AY2026-27-Q5", "AY2026-27-Q0", "2026-Q1", "Nov-2026", "W2026-12-01", "W2026-02-30", "", null, "2026-11 "]) {
  eq(`periodType rejects ${JSON.stringify(bad)}`, periodType(bad), null);
}

eq("Q1 range", periodRange("AY2026-27-Q1"), { from: "2026-07-01", to: "2026-09-30" });
eq("Q2 range", periodRange("AY2026-27-Q2"), { from: "2026-10-01", to: "2026-12-31" });
eq("Q3 range is next calendar year", periodRange("AY2026-27-Q3"), { from: "2027-01-01", to: "2027-03-31" });
eq("Q4 range", periodRange("AY2026-27-Q4"), { from: "2027-04-01", to: "2027-06-30" });
eq("academic year range", periodRange("AY2026-27"), { from: "2026-07-01", to: "2027-06-30" });
eq("leap-year February", periodRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
eq("week range", periodRange("W2026-11-30"), { from: "2026-11-30", to: "2026-12-06" });
eq("days in Q3 2027 (Jan-Mar, no leap)", periodDays("AY2026-27-Q3"), 90);
eq("days in an academic year with Feb 29 2028", periodDays("AY2027-28"), 366);

eq("previous month across a year", previousPeriod("2027-01"), "2026-12");
eq("previous quarter: Q3 -> Q2", previousPeriod("AY2026-27-Q3"), "AY2026-27-Q2");
eq("previous quarter: Q1 -> last year's Q4", previousPeriod("AY2026-27-Q1"), "AY2025-26-Q4");
eq("previous academic year", previousPeriod("AY2026-27"), "AY2025-26");
eq("previous week", previousPeriod("W2026-11-30"), "W2026-11-23");

eq("label month", periodLabel("2026-11"), "Nov 2026");
eq("label quarter", periodLabel("AY2026-27-Q3"), "Q3 2026–27 (Jan–Mar 2027)");
eq("label year", periodLabel("AY2026-27"), "2026–27 (Jul 2026–Jun 2027)");
eq("label week", periodLabel("W2026-11-30"), "Week of Nov 30, 2026");

// ---------- 2. budget calculations ----------
const data = {
  today: "2026-11-15",
  spending: [
    { department: "Care", period: "2026-08", spent: 50 },
    { department: "Care", period: "2026-10", spent: 100 },
    { department: "Care", period: "2026-11", spent: 60.25 },
    { department: "Care", period: "2027-01", spent: 30 },
    { department: "Other", period: "2026-11", spent: 999 },
  ],
  budgets: [
    { department: "Care", periodType: "month", period: "2026-11", amount: 60.25 },
    { department: "Care", periodType: "month", period: "2026-10", amount: 90 },
    { department: "Care", periodType: "quarter", period: "AY2026-27-Q2", amount: 200 },
    { department: "Care", periodType: "year", period: "AY2026-27", amount: 1000 },
    { department: "Care", period: "2026-08", amount: 0 }, // no periodType: read from the code (month)
    { department: "Other", periodType: "quarter", period: "AY2026-27-Q2", amount: 1 },
  ],
};
const at = (rows, p) => rows.find((r) => r.period === p);
let rows = budgetRows(data, "Care", "month");
eq("month rows: every month with spending or a budget, oldest first", rows.map((r) => r.period), ["2026-08", "2026-10", "2026-11", "2027-01"]);
check("Oct: spent 100 of 90 is over by 10", at(rows, "2026-10").over === true && at(rows, "2026-10").remaining === -10 && at(rows, "2026-10").level === "over", at(rows, "2026-10"));
check("Nov: spent exactly the budget is a warning, not over", at(rows, "2026-11").over === false && at(rows, "2026-11").remaining === 0 && at(rows, "2026-11").level === "warn", at(rows, "2026-11"));
check("Aug: $0 budget with spending is over", at(rows, "2026-08").over === true && at(rows, "2026-08").used === Infinity, at(rows, "2026-08"));
check("Jan: no budget, no warning", at(rows, "2027-01").budget === null && at(rows, "2027-01").over === false && at(rows, "2027-01").level === "", at(rows, "2027-01"));
check("statuses past / current / future", at(rows, "2026-10").status === "past" && at(rows, "2026-11").status === "current" && at(rows, "2027-01").status === "future");
eq("month-end estimate (60.25 over 15 of 30 days)", at(rows, "2026-11").estimate, { amount: 120.5, day: 15, days: 30 });
check("other departments' spending isn't counted", !rows.some((r) => r.spent === 999));

rows = budgetRows(data, "Care", "quarter");
eq("quarter rows", rows.map((r) => r.period), ["AY2026-27-Q1", "AY2026-27-Q2", "AY2026-27-Q3"]);
check("Q2 spent = Oct + Nov (100 + 60.25)", at(rows, "AY2026-27-Q2").spent === 160.25 && at(rows, "AY2026-27-Q2").remaining === 39.75, at(rows, "AY2026-27-Q2"));
check("Q2 at 80% is a warning", at(rows, "AY2026-27-Q2").level === "warn" && !at(rows, "AY2026-27-Q2").over, at(rows, "AY2026-27-Q2"));
check("Q1 holds August", at(rows, "AY2026-27-Q1").spent === 50 && at(rows, "AY2026-27-Q1").budget === null, at(rows, "AY2026-27-Q1"));
check("Q3 holds January", at(rows, "AY2026-27-Q3").spent === 30 && at(rows, "AY2026-27-Q3").status === "future", at(rows, "AY2026-27-Q3"));
eq("quarter estimate (46 of 92 days)", at(rows, "AY2026-27-Q2").estimate, { amount: 320.5, day: 46, days: 92 });
check("month budgets aren't mixed into quarters", rows.every((r) => r.budget === null || r.period === "AY2026-27-Q2"));

rows = budgetRows(data, "Care", "year");
eq("year rows", rows.map((r) => r.period), ["AY2026-27"]);
check("year spent = all four months, remaining against $1000", rows[0].spent === 240.25 && rows[0].remaining === 759.75 && rows[0].level === "ok", rows[0]);

// ---------- 3. the API ----------
const DEPTS = ["Department 1", "Retriever Care"];
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", department: null },
  head: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  worker: { id: 3, name: "worker1", role: "department_worker", department: "Retriever Care" },
  workerNoDept: { id: 4, name: "worker2", role: "department_worker", department: null },
};
const tokens = Object.fromEntries(Object.keys(USERS).map((k) => [k, `token-${k}`]));
// Retriever Care: 2 x Resource 1 ($5) in Oct 2026 and 3 in Nov 2026 = $25 in Q2. Department 1: 1 in Nov.
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const usage = [
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-10-02"],
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-10-03"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Care", "2026-11-02"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Care", "2026-11-03"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Care", "2026-11-04"],
  ["Cy Day", "EF9012", "Resource 1", "Department 1", "2026-11-05"],
];
const stored = new Map(); // "department|type|period" -> row
const writes = [];
const audits = [];
const repo = {
  findSession: async (hash) => Object.entries(tokens).map(([k, t]) => hashToken(t) === hash && USERS[k]).find(Boolean) || null,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [{ id: 1, name: "Resource 1", price: 5 }],
  listGpas: async () => [],
  listAllColumns: async () => columns.map((name, i) => ({ table_id: 1, col_index: i, name })),
  listCells: async (tableId, cols) =>
    usage.flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 ? row[c] : null }))),
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }],
  listBudgets: async (departments) => [...stored.values()].filter((b) => departments.includes(b.department)),
  upsertBudget: async ({ department, periodType: type, period, amount, userId }) => {
    writes.push({ department, type, period, amount, userId });
    stored.set(`${department}|${type}|${period}`, { department, period_type: type, period, amount, set_by: "x", updated_at: new Date() });
  },
  addAudit: async (a) => audits.push(a),
};
const server = http.createServer(createApp({ repo, config: { now: () => new Date(2026, 10, 15, 12) } })); // Nov 15 2026
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function call(who, method, path, body) {
  const headers = who ? { cookie: `sid=${tokens[who]}` } : {};
  if (method !== "GET") headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const put = (who, dept, period, amount) => call(who, "PUT", `/api/budgets/${encodeURIComponent(dept)}/${period}`, { amount });
const expectStatus = async (name, p, status) => {
  const r = await p;
  check(name, r.status === status, `got ${r.status} ${JSON.stringify(r.data)}`);
  return r;
};

let r = await expectStatus("admin sets a quarter budget", put("admin", "Retriever Care", "AY2026-27-Q2", 20), 200);
check("quarter stored with its type", r.data.periodType === "quarter" && writes.at(-1).type === "quarter" && writes.at(-1).period === "AY2026-27-Q2", writes.at(-1));
check("quarter change logged with a readable label", audits.at(-1)?.detail === "admin1: set the Retriever Care budget for AY2026-27-Q2 (Q2 2026–27 (Oct–Dec 2026)) to $20.00 (was not set)", audits.at(-1));
await expectStatus("admin sets an academic-year budget", put("admin", "Retriever Care", "AY2026-27", 500), 200);
check("year stored with its type", writes.at(-1).type === "year", writes.at(-1));
await expectStatus("admin sets a month budget", put("admin", "Retriever Care", "2026-11", 15), 200);
check("month, quarter and year are stored separately", stored.size === 3, [...stored.keys()]);
await expectStatus("admin sets Department 1's quarter", put("admin", "Department 1", "AY2026-27-Q2", 100), 200);
const n = writes.length;
for (const bad of ["AY2026-28", "AY2026-27-Q5", "2026-Q2", "W2026-11-30", "2026-13"]) {
  await expectStatus(`period ${bad} refused`, put("admin", "Retriever Care", bad, 1), 400);
}
check("no writes from refused periods", writes.length === n);

r = await expectStatus("admin reads budgets", call("admin", "GET", "/api/budgets"), 200);
check("budgets carry their period type", r.data.budgets.some((b) => b.periodType === "quarter" && b.period === "AY2026-27-Q2" && b.amount === 20), r.data.budgets);
const ov = (d, t) => r.data.overview.find((x) => x.department === d && x.periodType === t);
check("overview: every department x month/quarter/year", r.data.overview.length === 6, r.data.overview.length);
check("overview quarter: Retriever Care spent $25 of $20, $5 over", ov("Retriever Care", "quarter")?.spent === 25 && ov("Retriever Care", "quarter").over === true && ov("Retriever Care", "quarter").remaining === -5, ov("Retriever Care", "quarter"));
check("overview month: $15 of $15 is not over", ov("Retriever Care", "month")?.spent === 15 && ov("Retriever Care", "month").over === false && ov("Retriever Care", "month").level === "warn", ov("Retriever Care", "month"));
check("overview year: $25 of $500 is fine", ov("Retriever Care", "year")?.over === false && ov("Retriever Care", "year").remaining === 475, ov("Retriever Care", "year"));
check("overview: Department 1 $5 of $100 not over", ov("Department 1", "quarter")?.spent === 5 && ov("Department 1", "quarter").over === false, ov("Department 1", "quarter"));
check("overview: no budget means not over", ov("Department 1", "month")?.budget === null && ov("Department 1", "month").over === false, ov("Department 1", "month"));
check("admin can edit", r.data.canEdit === true);

await expectStatus("head sets own quarter", put("head", "Retriever Care", "AY2026-27-Q2", 30), 200);
check("head's change updates the same quarter row", stored.get("Retriever Care|quarter|AY2026-27-Q2").amount === 30 && stored.size === 4, stored.size);
await expectStatus("head can't set another department's year", put("head", "Department 1", "AY2026-27", 1), 403);
r = await expectStatus("head reads budgets", call("head", "GET", "/api/budgets"), 200);
check("head overview is only their department", r.data.overview.every((x) => x.department === "Retriever Care") && r.data.overview.length === 3, r.data.overview);
check("head can edit", r.data.canEdit === true);

r = await expectStatus("worker can't read budgets (money pages are for admins and heads)", call("worker", "GET", "/api/budgets"), 403);
const w = writes.length;
await expectStatus("worker can't set own month", put("worker", "Retriever Care", "2026-11", 1), 403);
await expectStatus("worker can't set own quarter", put("worker", "Retriever Care", "AY2026-27-Q2", 1), 403);
await expectStatus("worker can't set own year", put("worker", "Retriever Care", "AY2026-27", 1), 403);
await expectStatus("worker can't set another department", put("worker", "Department 1", "2026-11", 1), 403);
await expectStatus("worker with no department can't read", call("workerNoDept", "GET", "/api/budgets"), 403);
check("no writes from workers", writes.length === w);
await expectStatus("logged out can't set a quarter", put(null, "Retriever Care", "AY2026-27-Q2", 1), 401);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
