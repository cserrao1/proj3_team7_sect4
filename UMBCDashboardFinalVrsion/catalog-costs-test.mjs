// Resource cost test: runs the real API (createApp) against an in-memory fake repo, so it needs no database
// and changes nothing. Run with: node catalog-costs-test.mjs
//   1. Only admins may read the catalog or change a cost (heads, workers, guests 403; logged out 401).
//   2. Costs are checked: a number, 0 or more, at most 2 decimals. Refused requests write nothing.
//   3. A big change (to/from $0, or 50%+ either way) needs confirm: true, and says what it would change.
//   4. Each change is in the activity log with who, the old and the new value.
//   5. Finances, Reports (and the CSV export's prices) and Budgets use the new cost straight away.
//   6. seedCatalog copies catalog.js only once and never overwrites a price.
import http from "node:http";
import { createApp, isBigCostChange } from "./server/app.js";
import { hashToken } from "./server/auth.js";
import { seedCatalog } from "./server/seed.js";

const DEPTS = ["Department 1", "Retriever Care"];
const USERS = {
  admin: { id: 1, name: "admin1", role: "admin", department: null },
  head: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  worker: { id: 3, name: "worker1", role: "department_worker", department: "Retriever Care" },
  guest: { id: 4, name: "guest1", role: "guest", department: "Retriever Care" },
};
const tokens = Object.fromEntries(Object.keys(USERS).map((k) => [k, `token-${k}`]));
const resources = [
  { id: 1, name: "Resource 1", price: 5 },
  { id: 2, name: "Pantry visit", price: 10 },
];
// Retriever Care used Resource 1 three times and Pantry visit once, all in November 2026.
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const rows = [
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-11-02"],
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-11-03"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Care", "2026-11-04"],
  ["Bo Kim", "CD5678", "Pantry visit", "Retriever Care", "2026-11-05"],
];
const audits = [];
const priceWrites = [];
const repo = {
  findSession: async (hash) => Object.entries(tokens).map(([k, t]) => hashToken(t) === hash && USERS[k]).find(Boolean) || null,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => resources.map((r) => ({ ...r })),
  setResourcePrice: async (id, price) => {
    const r = resources.find((x) => x.id === id);
    if (!r) return null;
    const before = r.price;
    r.price = price;
    priceWrites.push({ id, price });
    return { name: r.name, before };
  },
  listGpas: async () => [],
  listAllColumns: async () => columns.map((name, i) => ({ table_id: 1, col_index: i, name })),
  listCells: async (tableId, cols) =>
    rows.flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 ? row[c] : null }))),
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }],
  listBudgets: async () => [],
  countUsers: async () => 4,
  addAudit: async (a) => audits.push(a),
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
const patch = (who, id, body) => call(who, "PATCH", `/api/admin/resources/${id}`, body);

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}
const expectStatus = async (name, p, status) => {
  const r = await p;
  check(name, r.status === status, `got ${r.status} ${JSON.stringify(r.data)}`);
  return r;
};

// ---------- 1. permissions ----------
let r = await expectStatus("admin reads the catalog", call("admin", "GET", "/api/admin/catalog"), 200);
check("catalog lists each resource's cost and uses", JSON.stringify(r.data.resources.map(({ id, name, price, uses }) => ({ id, name, price, uses }))) === JSON.stringify([
  { id: 1, name: "Resource 1", price: 5, uses: 3 }, { id: 2, name: "Pantry visit", price: 10, uses: 1 }]), r.data.resources);
for (const who of ["head", "worker", "guest"]) {
  await expectStatus(`${who} can't read the catalog`, call(who, "GET", "/api/admin/catalog"), 403);
  await expectStatus(`${who} can't change a cost`, patch(who, 1, { price: 6 }), 403);
}
await expectStatus("logged out can't read the catalog", call(null, "GET", "/api/admin/catalog"), 401);
await expectStatus("logged out can't change a cost", patch(null, 1, { price: 6 }), 401);
check("no price written by refused roles", priceWrites.length === 0, priceWrites);

// ---------- 2. validation ----------
for (const [label, price] of [["negative", -1], ["negative text", "-0.01"], ["text", "lots"], ["3 decimals", 1.234], ["3 decimals text", "1.005"],
  ["empty text", ""], ["null", null], ["too large", 100000000], ["exponent", "1e3"], ["comma", "1,5"]]) {
  await expectStatus(`${label} cost refused`, patch("admin", 1, { price }), 400);
}
await expectStatus("missing price refused", patch("admin", 1, {}), 400);
await expectStatus("unknown resource is 404", patch("admin", 99, { price: 1 }), 404);
check("no writes from refused requests", priceWrites.length === 0 && audits.length === 0, { priceWrites, audits });

// ---------- 3 + 4. small and big changes, activity log ----------
r = await expectStatus("small change saves (5 -> 6)", patch("admin", 1, { price: 6 }), 200);
check("answer has old and new value", r.data.before === 5 && r.data.price === 6 && r.data.changed === true, r.data);
check("activity log: who, old and new value", audits.length === 1 && audits[0].userId === 1 && audits[0].action === "resource.cost" &&
  audits[0].detail === "admin1: changed the cost of Resource 1 from $5.00 to $6.00 per use", audits);
r = await expectStatus("2 decimals as text saves (6 -> 6.50)", patch("admin", 1, { price: "6.50" }), 200);
check("stored as a number", resources[0].price === 6.5, resources[0]);
r = await expectStatus("same value again: nothing to change", patch("admin", 1, { price: 6.5 }), 200);
check("unchanged value is not logged", r.data.changed === false && audits.length === 2, audits.length);

const writesBefore = priceWrites.length;
r = await expectStatus("big change without confirm is held (6.50 -> 13)", patch("admin", 1, { price: 13 }), 409);
check("held change asks for confirmation with its effect", r.data.needsConfirm === true && r.data.uses === 3 && r.data.totalChange === 19.5 && r.data.before === 6.5, r.data);
check("held change wrote nothing", priceWrites.length === writesBefore && resources[0].price === 6.5);
await expectStatus("confirm must be exactly true", patch("admin", 1, { price: 13, confirm: "yes" }), 409);
r = await expectStatus("big change with confirm saves", patch("admin", 1, { price: 13, confirm: true }), 200);
check("confirmed change logged", audits.at(-1).detail.endsWith("from $6.50 to $13.00 per use"), audits.at(-1));
await expectStatus("change to $0 needs confirm", patch("admin", 2, { price: 0 }), 409);
await expectStatus("change to $0 with confirm saves", patch("admin", 2, { price: 0, confirm: true }), 200);
await expectStatus("change from $0 needs confirm", patch("admin", 2, { price: 10 }), 409);
await expectStatus("change from $0 with confirm saves", patch("admin", 2, { price: 10, confirm: true }), 200);

check("big-change rule: 50% up is big", isBigCostChange(10, 15));
check("big-change rule: 50% down is big", isBigCostChange(10, 5));
check("big-change rule: 49% is not big", !isBigCostChange(10, 14.9) && !isBigCostChange(10, 5.1));
check("big-change rule: to or from $0 is big", isBigCostChange(0, 0.01) && isBigCostChange(0.01, 0));
check("big-change rule: no change is not big", !isBigCostChange(0, 0) && !isBigCostChange(7, 7));

// ---------- 5. every money number uses the new cost (Resource 1 = $13, Pantry visit = $10) ----------
r = await expectStatus("admin report", call("admin", "GET", "/api/reports/resources"), 200);
check("finance total uses new costs (3 x 13 + 10)", r.data.finance.totalSpent === 49, r.data.finance.totalSpent);
check("CSV export prices use the new cost", r.data.finance.prices.find((p) => p.name === "Resource 1")?.value === 13, r.data.finance.prices);
check("department spending uses the new cost", r.data.finance.byDepartment.find((d) => d.name === "Retriever Care")?.spent === 49, r.data.finance.byDepartment);
check("monthly spending uses the new cost", r.data.finance.byMonth[0]?.spent === 49, r.data.finance.byMonth);
r = await expectStatus("head budgets", call("head", "GET", "/api/budgets"), 200);
check("budget spending uses the new cost", r.data.spending[0]?.spent === 49, r.data.spending);
r = await expectStatus("worker report", call("worker", "GET", "/api/reports/resources"), 200);
check("worker's finance numbers use the new cost", r.data.finance.totalSpent === 49, r.data.finance.totalSpent);
r = await expectStatus("public catalog", call(null, "GET", "/api/catalog"), 200);
check("public catalog still never shows costs", r.data.resources.length === 2 && !JSON.stringify(r.data).includes("price") && !JSON.stringify(r.data).includes("13"), r.data);

// ---------- 6. seedCatalog: once, never overwrites ----------
function fakePool(seeded) {
  const log = [];
  return {
    log,
    query: async (sql, params) => {
      log.push(sql);
      if (/FROM app_meta/.test(sql)) return [seeded ? [{ v: "x" }] : []];
      return [{ affectedRows: 0 }];
    },
  };
}
let pool = fakePool(true);
check("seed skipped once marked", (await seedCatalog(pool, { departments: ["A"], resources: [{ name: "R", value: 1 }] })) === false && pool.log.length === 1, pool.log);
pool = fakePool(false);
await seedCatalog(pool, { departments: ["A"], resources: [{ name: "R", value: 1 }] });
check("first seed inserts and marks", pool.log.some((s) => /INSERT IGNORE INTO departments/.test(s)) && pool.log.some((s) => /INSERT IGNORE INTO resources/.test(s)) && pool.log.some((s) => /INTO app_meta/.test(s)), pool.log);
check("seed never overwrites an existing price", !pool.log.some((s) => /ON DUPLICATE KEY UPDATE|UPDATE resources/i.test(s)), pool.log);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
