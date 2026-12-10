// Manual entry (POST /api/entries, merged from Charles's v24): runs the real API (createApp) against an
// in-memory fake repo, so it needs no database and changes nothing. Run with: node manual-entry-test.mjs
import http from "node:http";
import { createApp } from "./server/app.js";
import { hashToken } from "./server/auth.js";

const DEPTS = ["Department 1", "Department 2", "Retriever Care", "Retriever Essentials"];
const RESOURCES = [{ name: "Resource 1", price: 5 }, { name: "Pantry visit", price: 10 }, { name: "Wellbeing check-in", price: 25 }];
const USERS = {
  admin1: { id: 1, name: "admin1", role: "admin", department: null },
  head1: { id: 2, name: "head1", role: "department_head", department: "Retriever Care" },
  worker1: { id: 3, name: "worker1", role: "department_worker", department: "Retriever Essentials" },
  nodept: { id: 4, name: "nodept", role: "department_worker", department: null },
  oldguest: { id: 5, name: "oldguest", role: "guest", department: "Department 1" }, // legacy role -> worker
};
const entries = [];
const audit = [];
let auditBroken = false;
const knownStudents = new Set(["ann lee|AB1234"]);

const repo = {
  findSession: async (h) => Object.values(USERS).find((u) => hashToken(`t-${u.name}`) === h) || null,
  listDepartments: async () => DEPTS.map((name, i) => ({ id: i + 1, name })),
  listResources: async () => RESOURCES.map((r, i) => ({ id: i + 1, ...r })),
  countUsers: async () => Object.keys(USERS).length,
  addManualEntry: async (e, userId) => {
    entries.push({ ...e, userId });
    const k = `${e.name.toLowerCase()}|${e.code}`;
    const isNew = !knownStudents.has(k);
    knownStudents.add(k);
    return { newStudent: isNew, documentId: 50 };
  },
  addAudit: async (a) => {
    if (auditBroken) throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" });
    audit.push(a);
  },
};

const server = http.createServer(createApp({ repo }));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
async function post(who, body, path = "/api/entries") {
  const headers = { "content-type": "application/json", ...(who ? { cookie: `sid=t-${who}` } : {}) };
  const res = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
}
const entry = (over = {}) => ({ studentName: "Ann Lee", studentCode: "AB1234", department: "Retriever Care", resource: "Wellbeing check-in", date: "2026-11-20", ...over });

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : `  ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)}`}`);
}
const last = () => entries.at(-1);

// ---------- who may pick which department ----------
let n = entries.length;
let r = await post("admin1", entry({ department: "retriever essentials", studentName: "Bo  Kim", studentCode: "cd5678" }));
check("admin can enter for any department", r.status === 201 && last()?.department === "Retriever Essentials", r.text);
check("code is upper-cased and the name tidied", last()?.code === "CD5678" && last()?.name === "Bo Kim", last());
check("admin is told whether the student was new", r.data?.newStudent === true && r.data?.ok === true, r.data);
r = await post("head1", entry());
check("head can enter for their own department", r.status === 201 && last()?.department === "Retriever Care" && r.data.newStudent === false, r.text);
n = entries.length;
r = await post("head1", entry({ department: "Department 1" }));
check("head can't enter for another department", r.status === 403 && entries.length === n, r.text);
r = await post("head1", entry({ department: undefined }));
check("head without a department choice gets their own", r.status === 201 && last()?.department === "Retriever Care", r.text);
r = await post("worker1", entry({ department: "Retriever Essentials", studentName: "Cy Day", studentCode: "EF9012" }));
check("worker can enter for their own department", r.status === 201 && last()?.department === "Retriever Essentials", r.text);
check("worker gets nothing back about stored data", JSON.stringify(r.data) === '{"ok":true}', r.text);
n = entries.length;
r = await post("worker1", entry({ department: "Retriever Care" }));
check("worker can't enter for another department", r.status === 403 && entries.length === n, r.text);
r = await post("nodept", entry({ department: "Retriever Care" }));
check("worker with no department is refused", r.status === 403 && entries.length === n, r.text);
r = await post("oldguest", entry({ department: "Department 1", studentName: "Dee Park", studentCode: "GH3456" }));
check("a guest can't enter records", r.status === 403, r.text);
r = await post(null, entry());
check("without login: 401", r.status === 401, r.status);

// ---------- this project's rules ----------
n = entries.length;
for (const [over, why] of [
  [{ studentCode: "12345" }, "5-digit code (the old rule)"],
  [{ studentCode: "AB12345" }, "code too long"],
  [{ studentCode: "A12345" }, "1 letter"],
  [{ studentCode: "" }, "missing code"],
  [{ studentName: "  " }, "blank name"],
  [{ department: "Department 3" }, "department not on the list"],
  [{ department: "Admin" }, "role name as a department"],
  [{ resource: "Resource 9" }, "resource not on the list"],
  [{ resource: "" }, "missing resource"],
  [{ date: "2026-02-30" }, "impossible date"],
  [{ date: "11/20/2026" }, "wrong date format"],
  [{ date: "1999-12-31" }, "date before 2000"],
]) {
  r = await post("admin1", entry(over));
  check(`refused: ${why}`, r.status === 400, `${r.status} ${r.text}`);
}
check("nothing saved by refused requests", entries.length === n, entries.length - n);
r = await post("admin1", entry({ date: undefined, studentName: "Eve Ng", studentCode: "IJ7890" }));
const d = new Date();
const todayLocal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
check("date defaults to today", r.status === 201 && last()?.date === todayLocal, last());
r = await post("admin1", entry({ resource: "pantry VISIT" }));
check("resource matched from the catalog, ignoring case", r.status === 201 && last()?.resource === "Pantry visit", last());

// ---------- activity log ----------
const a = audit.at(-1);
check("each record is logged as entry.add", a?.action === "entry.add" && a.userId === 1 && /admin1: entered a record by hand: Pantry visit, Retriever Care, 2026-11-20/.test(a.detail), a);
check("the log never holds student names or codes", audit.every((x) => !/Ann Lee|Bo Kim|Cy Day|Dee Park|Eve Ng|AB1234|CD5678|EF9012|GH3456|IJ7890/i.test(x.detail)), audit);
check("one log line per saved record", audit.length === entries.length, `${audit.length} vs ${entries.length}`);
auditBroken = true;
r = await post("head1", entry({ studentName: "Fay Wu", studentCode: "KL1122" }));
check("a broken activity log never blocks the record", r.status === 201 && last()?.name === "Fay Wu", r.text);
auditBroken = false;

// ---------- catalog: resource names only ----------
const cat = await (await fetch(`${base}/api/catalog`)).json();
check("catalog lists the resource names", JSON.stringify(cat.resources) === JSON.stringify(RESOURCES.map((x) => x.name)), cat.resources);
check("catalog never includes resource values", !JSON.stringify(cat).includes('"price"') && !/\b(5|10|25)\b/.test(JSON.stringify(cat.resources)), cat);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
