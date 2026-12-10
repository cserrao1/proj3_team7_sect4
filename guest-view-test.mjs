// Guest view and admin safety test: runs the real API (createApp) against an in-memory fake repo,
// so it needs no database and changes nothing. Run with: node guest-view-test.mjs
import fs from "node:fs";
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";

// Usage data with real-looking names and codes, so we can prove they never leak.
const columns = ["Student Name", "Student Code", "Resource", "Department", "Date"];
const rows = [
  ["Ann Lee", "AB1234", "Resource 1", "Retriever Care", "2026-10-02"],
  ["Ann Lee", "AB1234", "Resource 2", "Retriever Care", "2026-11-03"],
  ["Bo Kim", "CD5678", "Resource 1", "Retriever Essentials", "2026-11-04"],
  ["Cy Day", "EF9012", "Resource 1", "Department 1", "2026-11-05"],
];
const SECRETS = ["Ann Lee", "AB1234", "Bo Kim", "CD5678", "Cy Day", "EF9012", "test-usage.csv"];

const users = new Map();
const add = (u) => users.set(u.name.toLowerCase(), { fullName: null, department: null, requestedRole: null, ...u });
add({ id: 1, name: "admin1", role: "admin" });
add({ id: 2, name: "admin2", role: "admin" });
add({ id: 3, name: "worker1", role: "department_worker", department: "Retriever Care", fullName: "Worker One" });
const sessions = new Map([
  [hashToken("t-admin1"), () => users.get("admin1")],
  [hashToken("t-admin2"), () => users.get("admin2")],
  [hashToken("t-worker"), () => users.get("worker1")],
  // An admin session whose account no longer counts (removed in another tab, say). It lets the
  // test reach the moment where someone with manage_users targets the only admin left.
  [hashToken("t-stale-admin"), () => ({ id: 99, name: "stale", role: "admin", department: null })],
]);

const repo = {
  findSession: async (h) => (sessions.has(h) ? { ...sessions.get(h)() } : null),
  countUsers: async () => users.size,
  countAdmins: async () => [...users.values()].filter((u) => u.role === "admin").length,
  findUserByKey: async (k) => (users.has(k) ? { ...users.get(k) } : null),
  listUsers: async () => [...users.values()].map((u) => ({ ...u })),
  updateUser: async (k, ch) => Object.assign(users.get(k), ch),
  deleteUserByKey: async (k) => users.delete(k),
  listDepartments: async () => ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"].map((name, i) => ({ id: i + 1, name })),
  listResources: async () => [{ id: 1, name: "Resource 1", price: 5 }, { id: 2, name: "Resource 2", price: 6 }],
  listGpas: async () => [{ name_key: "ann lee", code: "AB1234", gpa: 3.9 }],
  listAllColumns: async () => columns.map((name, i) => ({ table_id: 1, col_index: i, name })),
  listCells: async (t, cols) => rows.flatMap((row, r) => cols.map((c) => ({ row_index: r, col_index: c, value_text: row[c], value_date: c === 4 ? row[c] : null }))),
  listTableDepartments: async () => [{ table_id: 1, department: "Retriever Care" }],
};

async function start(config) {
  const server = http.createServer(createApp({ repo, config }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (who, method, path, body) => {
    const headers = who ? { cookie: `sid=${who}` } : {};
    if (method !== "GET") headers["content-type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    return { status: res.status, text: await res.text() };
  };
  return { server, call };
}

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(detail).slice(0, 300)}`}`);
}

// ---------- guest view on ----------
let { server, call } = await start({ guestView: true });
let r = await call(null, "GET", "/api/public/summary");
const summary = JSON.parse(r.text);
check("summary works without login", r.status === 200, r.text);
check("summary has only the aggregate fields", JSON.stringify(Object.keys(summary).sort()) === JSON.stringify(["byDepartment", "byMonth", "byResource", "sampleData", "totalUses"]), Object.keys(summary));
check("each list item is just a name and a count",
  ["byMonth", "byResource", "byDepartment"].every((k) => summary[k].every((i) => JSON.stringify(Object.keys(i).sort()) === '["name","uses"]' && typeof i.uses === "number")),
  JSON.stringify(summary));
check("no student names, codes or file names anywhere", SECRETS.every((s) => !r.text.includes(s)), r.text);
check("no money or GPA figures", !/spent|price|value|gpa|\$/i.test(r.text), r.text);
check("total uses", summary.totalUses === 4, summary.totalUses);
check("uses by month", JSON.stringify(summary.byMonth) === JSON.stringify([{ name: "2026-10", uses: 1 }, { name: "2026-11", uses: 3 }]), JSON.stringify(summary.byMonth));
check("uses by resource", summary.byResource.find((x) => x.name === "Resource 1")?.uses === 3 && summary.byResource.find((x) => x.name === "Resource 2")?.uses === 1, JSON.stringify(summary.byResource));
check("uses by department", summary.byDepartment.find((x) => x.name === "Retriever Care")?.uses === 2 && summary.byDepartment.find((x) => x.name === "Department 1")?.uses === 1, JSON.stringify(summary.byDepartment));
r = await call(null, "GET", "/api/catalog");
check("catalog tells the pages the guest view is on", JSON.parse(r.text).guestView === true, r.text);

// Every route in server/app.js that needs a permission must answer 401 without a login.
const source = fs.readFileSync(new URL("./server/app.js", import.meta.url), "utf8");
const routes = [...source.matchAll(/\["(GET|POST|PUT|PATCH|DELETE)", \/\^(.*?)\$\/, (null|"[a-z_]+")/g)].map(([, method, pattern, need]) => ({
  method,
  path: pattern.replace(/\\\//g, "/").replace(/\(\\d\+\)/g, "1").replace(/\(\[\^\/\]\+\)/g, "x"),
  need,
}));
const open = routes.filter((x) => x.need === "null").map((x) => `${x.method} ${x.path}`).sort();
check("the only routes open without login are the expected ones",
  JSON.stringify(open) === JSON.stringify(["GET /api/auth/me", "GET /api/catalog", "GET /api/health", "GET /api/public/summary", "POST /api/auth/login", "POST /api/auth/logout", "POST /api/auth/signup", "POST /api/auth/verify-email", "POST /api/auth/resend-verification"].sort()),
  open.join(", "));
const guarded = routes.filter((x) => x.need !== "null");
check(`found the guarded routes (${guarded.length})`, guarded.length >= 18, guarded.length);
for (const x of guarded) {
  r = await call(null, x.method, x.path.replace("/x/x", "/Retriever%20Care/2026-11"));
  check(`${x.method} ${x.path} without login is 401`, r.status === 401, `${r.status} ${r.text}`);
}

// ---------- last-admin safety ----------
r = await call("t-admin1", "PATCH", "/api/users/admin1", { role: "department_worker", department: "Department 1" });
check("an admin can't demote themselves", r.status === 409 && users.get("admin1").role === "admin", r.text);
r = await call("t-admin1", "DELETE", "/api/users/admin1");
check("an admin can't remove themselves", r.status === 409 && users.has("admin1"), r.text);
r = await call("t-admin1", "PATCH", "/api/users/admin2", { role: "department_worker", department: "Department 1" });
check("demoting one of two admins is allowed", r.status === 200 && users.get("admin2").role === "department_worker", r.text);
r = await call("t-stale-admin", "PATCH", "/api/users/admin1", { role: "department_head", department: "Department 1" });
check("the last admin can't be demoted", r.status === 409 && users.get("admin1").role === "admin" && /last admin/.test(r.text), r.text);
r = await call("t-stale-admin", "DELETE", "/api/users/admin1");
check("the last admin can't be removed", r.status === 409 && users.has("admin1") && /last admin/.test(r.text), r.text);
r = await call("t-stale-admin", "PATCH", "/api/users/admin1", { role: "admin" });
check("re-saving the last admin as admin is fine", r.status === 200 && users.get("admin1").role === "admin", r.text);
r = await call("t-worker", "DELETE", "/api/users/admin1");
check("a worker can't remove an admin", r.status === 403 && users.has("admin1"), r.text);

// ---------- decline a head request ----------
users.get("worker1").requestedRole = "department_head";
r = await call("t-worker", "POST", "/api/users/worker1/decline-head");
check("only manage_users can decline", r.status === 403 && users.get("worker1").requestedRole === "department_head", r.text);
r = await call(null, "POST", "/api/users/worker1/decline-head");
check("decline without login is 401", r.status === 401, r.text);
r = await call("t-admin1", "POST", "/api/users/worker1/decline-head");
const w = users.get("worker1");
check("decline clears the request and keeps a worker", r.status === 200 && w.requestedRole === null && w.role === "department_worker" && w.department === "Retriever Care", JSON.stringify(w));
r = await call("t-admin1", "POST", "/api/users/worker1/decline-head");
check("declining again (no request) is refused", r.status === 409, r.text);
server.close();

// ---------- guest view off ----------
({ server, call } = await start({ guestView: false }));
r = await call(null, "GET", "/api/public/summary");
check("GUEST_VIEW=false: summary is 404", r.status === 404 && SECRETS.every((s) => !r.text.includes(s)), `${r.status} ${r.text}`);
r = await call(null, "GET", "/api/catalog");
check("GUEST_VIEW=false: catalog hides the button", JSON.parse(r.text).guestView === false, r.text);
server.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
