// Sign-up, head request and user-management test: runs the real API (createApp) against an
// in-memory fake repo, so it needs no database and changes nothing. Run with: node signup-roles-test.mjs
import http from "node:http";
import { createApp } from "./server/app.js";

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const users = new Map(); // username_key -> user row
const sessions = new Map(); // token hash -> user id
let nextId = 1;

const repo = {
  countUsers: async () => users.size,
  countAdmins: async () => [...users.values()].filter((u) => u.role === "admin").length,
  createUser: async ({ name, key, hash, role, fullName, department, requestedRole }) => {
    if (users.has(key)) return null;
    const id = nextId++;
    users.set(key, { id, name, role, fullName, department, requestedRole, hash });
    return id;
  },
  findUserByKey: async (key) => (users.has(key) ? { ...users.get(key) } : null),
  listUsers: async () => [...users.values()].map(({ hash, ...u }) => ({ ...u })),
  updateUser: async (key, { role, department, requestedRole }) => Object.assign(users.get(key), { role, department, requestedRole }),
  deleteUserByKey: async (key) => users.delete(key),
  createSession: async (hash, userId) => sessions.set(hash, userId),
  findSession: async (hash) => {
    const u = [...users.values()].find((x) => x.id === sessions.get(hash));
    return u ? { id: u.id, name: u.name, role: u.role, fullName: u.fullName, department: u.department, requestedRole: u.requestedRole } : null;
  },
  deleteSession: async (hash) => sessions.delete(hash),
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  // Enough for the budget routes (used to check what a head can do after approval).
  listResources: async () => [],
  listGpas: async () => [],
  listAllColumns: async () => [],
  listCells: async () => [],
  listTableDepartments: async () => [],
  listBudgets: async () => [],
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

async function call(cookie, method, path, body) {
  const headers = cookie ? { cookie } : {};
  if (method !== "GET") headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(";")[0] : null };
}
const signup = (fields) => call(null, "POST", "/api/auth/signup", { password: "a-long-password", fullName: "Some Person", ...fields });

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`);
}
const stored = (name) => users.get(name.toLowerCase());

// --- the first account becomes the admin, whatever it asks for ---
let r = await call(null, "GET", "/api/catalog");
check("catalog says no users yet", r.data.hasUsers === false, r.data);
check("catalog returns only departments, flags and hasUsers", JSON.stringify(Object.keys(r.data).sort()) === JSON.stringify(["departments", "guestView", "hasUsers", "resources", "sampleData"]), r.data);
r = await call(null, "POST", "/api/auth/signup", { username: "first", password: "a-long-password", role: "department_head", department: "Retriever Care" });
check("first account is created without a name", r.status === 201, r);
check("first account is admin (not the head it asked for)", stored("first").role === "admin" && stored("first").requestedRole === null, stored("first"));
check("first account has no department", stored("first").department === null, stored("first"));
const admin = r.cookie;
r = await call(null, "GET", "/api/catalog");
check("catalog says users exist now", r.data.hasUsers === true, r.data);

// --- later sign-ups: never admin, never head ---
let before = users.size;
r = await signup({ username: "wantsadmin", role: "admin", department: "Retriever Care" });
check("signup as admin refused", r.status === 403 && users.size === before, r);
r = await signup({ username: "worker1", department: "Retriever Care" });
check("signup with no role becomes a worker", r.status === 201 && stored("worker1").role === "department_worker" && !stored("worker1").requestedRole, stored("worker1"));
const worker = r.cookie;
r = await signup({ username: "oldguest", role: "department_worker", department: "Department 1" });
check("worker signup takes effect at once", r.status === 201 && stored("oldguest").role === "department_worker" && !stored("oldguest").requestedRole, stored("oldguest"));
r = await signup({ username: "visitor", role: "guest" });
check("guest signup is a guest, no department needed", r.status === 201 && stored("visitor").role === "guest" && stored("visitor").department === null && !stored("visitor").requestedRole, stored("visitor"));
const visitor = r.cookie;
r = await call(visitor, "GET", "/api/documents");
check("a guest can't read documents", r.status === 403, r);
r = await call(visitor, "GET", "/api/users");
check("a guest can't list users", r.status === 403, r);
r = await signup({ username: "bogus", role: "superuser", department: "Department 1" });
check("unknown role refused", r.status === 400 && !stored("bogus"), r);
r = await signup({ username: "head1", role: "department_head", department: "retriever essentials" });
check("head signup is created as a worker", r.status === 201 && stored("head1").role === "department_worker", stored("head1"));
check("head signup has a pending head request", stored("head1").requestedRole === "department_head", stored("head1"));
check("department name stored as listed", stored("head1").department === "Retriever Essentials", stored("head1"));
check("signup reply shows role worker + request", r.data.user.role === "department_worker" && r.data.user.requestedRole === "department_head", r.data);
const headReq = r.cookie;

// --- departments are required and must be on the list, for both roles ---
before = users.size;
for (const role of ["department_worker", "department_head"]) {
  for (const department of [undefined, "", "Admin", "Guest", "Department 3", "Nowhere"]) {
    r = await signup({ username: `x${Math.random().toString(36).slice(2, 8)}`, role, department });
    check(`${role} with department ${JSON.stringify(department)} refused`, r.status === 400, r);
  }
}
r = await signup({ username: "noname", fullName: "", department: "Department 1" });
check("missing name refused after the first account", r.status === 400, r);
check("no accounts created by refused sign-ups", users.size === before, users.size - before);

// --- a head request stays a worker until approved ---
r = await call(headReq, "GET", "/api/auth/me");
check("pending head is a worker in /api/auth/me", r.data.user.role === "department_worker" && r.data.user.requestedRole === "department_head", r.data);
// Changed with approval (Dec 2026): workers, so pending heads too, may SEE their own budget, but not set it.
r = await call(headReq, "GET", "/api/budgets");
check("pending head is a worker, so can't read budgets", r.status === 403, r);
r = await call(headReq, "PUT", "/api/budgets/Retriever%20Essentials/2026-11", { amount: 5 });
check("pending head can't set head-only budgets", r.status === 403, r);
r = await call(headReq, "POST", "/api/users/head1/approve-head", {});
check("pending head can't approve themselves", r.status === 403 && stored("head1").role === "department_worker", r);
r = await call(worker, "POST", "/api/users/head1/approve-head", {});
check("worker can't approve", r.status === 403, r);
r = await call(null, "POST", "/api/users/head1/approve-head", {});
check("logged out can't approve", r.status === 401, r);
r = await call(admin, "POST", "/api/users/worker1/approve-head", {});
check("approving someone with no request is refused", r.status === 409 && stored("worker1").role === "department_worker", r);
r = await call(admin, "POST", "/api/users/head1/approve-head", {});
check("admin approves the head request", r.status === 200 && stored("head1").role === "department_head" && stored("head1").requestedRole === null, stored("head1"));
r = await call(headReq, "GET", "/api/budgets");
check("approved head now has head access", r.status === 200 && JSON.stringify(r.data.departments) === JSON.stringify(["Retriever Essentials"]), r);

// --- only manage_users can change roles or departments ---
r = await call(worker, "PATCH", "/api/users/oldguest", { role: "department_head" });
check("worker can't change roles", r.status === 403 && stored("oldguest").role === "department_worker", r);
r = await call(headReq, "PATCH", "/api/users/oldguest", { department: "Retriever Care" });
check("head can't change departments", r.status === 403 && stored("oldguest").department === "Department 1", r);
r = await call(headReq, "GET", "/api/users");
check("head can't list users", r.status === 403, r);
r = await call(admin, "GET", "/api/users");
check("admin lists users with their requests", r.status === 200 && r.data.users.every((u) => "requestedRole" in u), r.data);
r = await call(admin, "PATCH", "/api/users/oldguest", { department: "Retriever Care" });
check("admin changes a department", r.status === 200 && stored("oldguest").department === "Retriever Care", stored("oldguest"));
r = await call(admin, "PATCH", "/api/users/oldguest", { department: "Admin" });
check("department 'Admin' refused", r.status === 400 && stored("oldguest").department === "Retriever Care", r);
r = await call(admin, "PATCH", "/api/users/oldguest", { role: "guest" });
check("admin can make someone a guest", r.status === 200 && stored("oldguest").role === "guest", r);
r = await call(admin, "PATCH", "/api/users/oldguest", { role: "admin" });
check("making someone admin clears their department", r.status === 200 && stored("oldguest").role === "admin" && stored("oldguest").department === null, stored("oldguest"));
r = await call(admin, "PATCH", "/api/users/oldguest", { role: "department_worker" });
check("back to worker without a department is refused", r.status === 400 && stored("oldguest").role === "admin", r);
r = await call(admin, "PATCH", "/api/users/oldguest", { role: "department_worker", department: "Department 2" });
check("back to worker with a department works", r.status === 200 && stored("oldguest").role === "department_worker" && stored("oldguest").department === "Department 2", stored("oldguest"));
r = await call(admin, "PATCH", "/api/users/first", { role: "department_worker", department: "Department 1" });
check("admin can't change their own role", r.status === 409 && stored("first").role === "admin", r);
r = await signup({ username: "head2", role: "department_head", department: "Department 1" });
r = await call(admin, "PATCH", "/api/users/head2", { role: "department_worker" });
check("re-setting the same role leaves a pending request alone", r.status === 200 && stored("head2").requestedRole === "department_head", stored("head2").requestedRole);
r = await call(admin, "PATCH", "/api/users/head2", { role: "department_head" });
check("changing the role (to head) settles the request", r.status === 200 && stored("head2").role === "department_head" && stored("head2").requestedRole === null, stored("head2").requestedRole);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
