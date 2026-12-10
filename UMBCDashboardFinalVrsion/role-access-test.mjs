// Role-based access test: runs the real API (createApp) against a stand-in database, so it needs
// nothing running and changes nothing. Run with: node role-access-test.mjs   (also part of npm test)
//
// It calls every protected endpoint as each of the four roles (and once with no login) and compares
// what happened with what each role SHOULD be allowed to do:
//   admin             everything
//   department_head   everything except managing user accounts and the catalog (admin-only)
//   department_worker views their own department (student names and codes hidden) and uploads; no editing
//   guest             nothing
// "Denied" means the server refused the ROLE ("Your role can't do that."). A request that gets past the
// role check but then fails for another reason (bad input, empty stand-in data) counts as allowed.
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";

const ROLES = ["admin", "department_head", "department_worker", "guest"];
const users = Object.fromEntries(ROLES.map((role, i) => [role, { id: i + 1, name: role, role, fullName: role, department: role === "admin" ? null : "Retriever Care" }]));
const sessions = Object.fromEntries(ROLES.map((r) => [hashToken("tok-" + r), users[r]]));
const base = {
  findSession: async (hash) => sessions[hash] || null,
  findUserByKey: async () => ({ id: 99, name: "other", role: "guest", department: null }),
  getDocument: async () => ({ id: 1, department: "Retriever Care" }),
};
const repo = new Proxy(base, { get: (t, k) => (k in t ? t[k] : async () => []) });

const originalError = console.error;
console.error = () => {}; // the stand-in database makes some handlers log; that's noise here
const server = http.createServer(createApp({ repo }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base_url = `http://127.0.0.1:${server.address().port}`;

const ADMIN = ["admin"];
const DATA = ["admin", "department_head"]; // change data, see raw scan text
const VIEW = ["admin", "department_head", "department_worker"]; // view pages (a worker's are scoped to their department, names hidden)
const UPLOAD = ["admin", "department_head", "department_worker"];
const upload = { name: "a.csv", type: "csv", size: 1, tables: [{ title: "t", columns: ["a"], rows: [["1"]] }] };
const CALLS = [
  // [what it does, method, path, body, roles that are allowed]
  ["view documents", "GET", "/api/documents", null, VIEW],
  ["view dashboard", "GET", "/api/dashboard", null, VIEW],
  ["view students", "GET", "/api/students", null, VIEW],
  ["view a student's files", "GET", "/api/students/1/documents", null, VIEW],
  ["open a document", "GET", "/api/documents/1", null, VIEW],
  ["chart data", "GET", "/api/tables/1/series?x=0&y=1", null, VIEW],
  ["view report", "GET", "/api/reports/resources", null, VIEW],
  ["raw scan text", "GET", "/api/documents/1/raw", null, DATA],
  ["view budgets", "GET", "/api/budgets", null, DATA],
  ["set a budget", "PUT", "/api/budgets/Retriever%20Care/2026-11", { amount: 5 }, DATA],
  ["upload a document", "POST", "/api/documents", upload, UPLOAD],
  ["enter a record by hand", "POST", "/api/entries", { studentName: "Jane Doe", studentCode: "AB1234", resource: "Resource 1" }, UPLOAD],
  ["edit a table", "PUT", "/api/documents/1/tables/1", { columns: ["a"], rows: [["1"]] }, DATA],
  ["delete a document", "DELETE", "/api/documents/1", null, DATA],
  ["list users", "GET", "/api/users", null, ADMIN],
  ["change a role", "PATCH", "/api/users/x", { role: "admin" }, ADMIN],
  ["approve a head request", "POST", "/api/users/x/approve-head", {}, ADMIN],
  ["decline a head request", "POST", "/api/users/x/decline-head", {}, ADMIN],
  ["remove a user", "DELETE", "/api/users/x", null, ADMIN],
  ["read the activity log", "GET", "/api/audit", null, ADMIN],
  ["read the catalog (admin)", "GET", "/api/admin/catalog", null, ADMIN],
  ["read collaboration channels", "GET", "/api/collab/channels", null, VIEW],
  ["read collaboration people", "GET", "/api/collab/people", null, VIEW],
  ["read collaboration messages", "GET", "/api/collab/messages?channel=General", null, VIEW],
  ["send a collaboration message", "POST", "/api/collab/messages", { channel: "General", body: "hi" }, VIEW],
  ["add a department", "POST", "/api/admin/departments", { name: "New Dept" }, ADMIN],
  ["add a resource", "POST", "/api/admin/resources", { name: "New Resource", price: 1 }, ADMIN],
];

async function send(role, [, method, path, body]) {
  const res = await fetch(base_url + path, {
    method,
    headers: { ...(role ? { cookie: `sid=tok-${role}` } : {}), ...(method === "GET" ? {} : { "content-type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, denied: res.status === 403 && data?.error === "Your role can't do that.", data };
}

let failures = 0;
const fail = (msg) => { failures++; console.log("  FAIL:", msg); };

console.log("Each cell is what happened: ok = allowed, no = denied. A mismatch with the rules is marked FAIL.\n");
console.log("request".padEnd(30) + ROLES.map((r) => r.padEnd(19)).join("") + "not logged in");
for (const call of CALLS) {
  let line = call[0].padEnd(30);
  const problems = [];
  for (const role of ROLES) {
    const res = await send(role, call);
    const shouldAllow = call[4].includes(role);
    line += (res.denied ? "no" : "ok").padEnd(19);
    if (res.denied === shouldAllow) problems.push(`${role} was ${res.denied ? "denied" : "allowed"} but should be ${shouldAllow ? "allowed" : "denied"} (status ${res.status})`);
  }
  const anon = await send(null, call);
  line += anon.status === 401 ? "no" : `status ${anon.status}`;
  if (anon.status !== 401) problems.push(`a request with no login returned ${anon.status}, expected 401`);
  console.log(line);
  problems.forEach((p) => fail(`${call[0]}: ${p}`));
}

// The only thing open to everyone is the department/resource list that the sign-up and upload forms need.
const open = await fetch(base_url + "/api/catalog");
if (open.status !== 200) fail(`/api/catalog should be open to everyone (got ${open.status})`);

server.close();
console.error = originalError;
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll role checks passed");
process.exit(failures ? 1 : 0);
