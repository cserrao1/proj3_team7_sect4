// Runs the four browser tests and a 100-user load test against one address (your tunnel).
// Put this file in the project folder, then run:
//     node tunnel-check.mjs https://your-words.trycloudflare.com
// USE ONLY WITH THE TEST DATABASE: it creates 100 test accounts and test records in "Department 2".
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const BASE = (process.argv[2] || "").replace(/\/+$/, "");
const USERS = 100;
const DEPT = "Department 2";
const RESOURCE = "Resource 1";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!/^https?:\/\//.test(BASE)) {
  console.error("Usage: node tunnel-check.mjs https://your-words.trycloudflare.com");
  process.exit(1);
}

const timings = [];
async function call(method, url, { cookie, body, record = false } = {}) {
  const started = performance.now();
  let out;
  try {
    const res = await fetch(BASE + url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    out = { status: res.status, ok: res.ok && data !== null, data, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  } catch (err) {
    out = { status: 0, ok: false, data: { error: err.cause?.code || err.message } };
  }
  if (record) timings.push({ url, ms: performance.now() - started, status: out.status, ok: out.ok, error: out.data?.error });
  return out;
}

async function waitForSite() {
  console.log(`Waiting for ${BASE} ...`);
  for (let i = 0; i < 30; i++) {
    if ((await call("GET", "/api/health")).ok) return;
    await sleep(3000);
  }
  throw new Error("The address didn't answer. Check that the server, preview and tunnel are all running.");
}

function browserTests() {
  const results = [];
  for (const name of ["availability", "compatibility", "security", "stability"]) {
    const original = path.join(HERE, `${name}-test.mjs`);
    const copy = path.join(HERE, `tunnel_tmp_${name}.mjs`); // not picked up by npm test
    if (!existsSync(original)) { results.push([name, "NOT RUN (file missing)"]); continue; }
    const source = readFileSync(original, "utf8");
    if (!source.includes("http://localhost:5173")) { results.push([name, "NOT RUN (couldn't set address)"]); continue; }
    console.log(`Running ${name} test${name === "stability" ? " (takes a few minutes)" : ""} ...`);
    try {
      writeFileSync(copy, source.replaceAll("http://localhost:5173", BASE));
      const r = spawnSync(process.execPath, [copy], {
        cwd: HERE, encoding: "utf8", timeout: 10 * 60 * 1000, env: { ...process.env, APP_URL: BASE },
      });
      const ok = r.status === 0 && !/^\s*RESULT:\s*FAIL\b/m.test(r.stdout || "");
      if (!ok) console.log(`${r.stdout || ""}${r.stderr || ""}`.split("\n").slice(-25).join("\n"));
      results.push([name, ok ? "PASS" : "FAIL"]);
    } finally {
      rmSync(copy, { force: true });
    }
  }
  return results;
}

async function loadTest() {
  const catalog = await call("GET", "/api/catalog");
  if (!catalog.ok) throw new Error("Couldn't read the catalog.");
  // The first account ever made becomes admin, so never run against an empty system.
  if (!catalog.data.hasUsers) throw new Error("No accounts exist yet. Create your admin account first, then run this again.");
  // The test accounts have no real mailboxes, so they could never be confirmed.
  if (catalog.data.emailVerification) throw new Error("Email confirmation is on. Blank GMAIL_USER in .env, restart the server, then run this again.");

  const run = Date.now().toString(36);
  const password = randomBytes(18).toString("base64url");
  const users = Array.from({ length: USERS }, (_, i) => ({ i, username: `load${run}_${i}` }));

  console.log(`Creating ${USERS} test accounts ...`);
  for (let start = 0; start < USERS; start += 10) {
    await Promise.all(users.slice(start, start + 10).map(async (u) => {
      const r = await call("POST", "/api/auth/signup", {
        body: { username: u.username, password, fullName: `Load User ${u.i}`, department: DEPT },
      });
      if (r.status !== 201) throw new Error(`Couldn't create a test account: ${r.status} ${r.data?.error || ""}`);
      u.cookie = r.cookie;
    }));
  }

  const uses = async () => {
    const r = await call("GET", "/api/reports/resources", { cookie: users[0].cookie });
    if (!r.ok) throw new Error(`Couldn't read the report: ${r.status} ${r.data?.error || ""}`);
    return r.data.totals.uses;
  };
  const before = await uses();
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let saved = 0;

  console.log(`Running ${USERS} users at the same time ...`);
  await Promise.all(users.map(async (u) => {
    const login = await call("POST", "/api/auth/login", { body: { username: u.username, password }, record: true });
    if (!login.ok) return;
    const cookie = login.cookie;
    const name = `Load Student ${u.i}`;
    const code = `LT${String(u.i).padStart(4, "0")}`;
    await call("GET", "/api/dashboard", { cookie, record: true });
    await call("GET", "/api/reports/resources", { cookie, record: true });
    const upload = await call("POST", "/api/documents", {
      cookie, record: true,
      body: {
        name: `loadtest-${run}-${u.i}.csv`, type: "csv", department: DEPT, size: 100,
        students: [{ name, code }], warnings: [], raw: [],
        tables: [{ title: "loadtest", warnings: [], columns: ["Student Name", "Student Code", "Resource", "Department", "Date"], rows: [[name, code, RESOURCE, DEPT, today]] }],
      },
    });
    if (upload.status === 201) saved++;
    const entry = await call("POST", "/api/entries", {
      cookie, record: true,
      body: { studentName: name, studentCode: code, department: DEPT, resource: RESOURCE, date: today },
    });
    if (entry.status === 201) saved++;
  }));

  const added = (await uses()) - before;
  const ms = timings.map((t) => t.ms).sort((a, b) => a - b);
  const at = (share) => ms[Math.max(0, Math.ceil(share * ms.length) - 1)];
  const failed = timings.filter((t) => !t.ok);
  for (const f of failed.slice(0, 5)) console.log(`  error: ${f.url} -> ${f.status} ${f.error || ""}`);
  return {
    requests: timings.length,
    expected: USERS * 5,
    errors: failed.length,
    limited: timings.filter((t) => t.status === 429).length,
    median: Math.round(at(0.5)),
    p95: Math.round(at(0.95)),
    saved,
    added,
  };
}

let exit = 0;
try {
  await waitForSite();
  const browser = process.env.SKIP_BROWSER ? [] : browserTests();
  const load = await loadTest();
  const match = load.added === load.saved && load.saved === USERS * 2;

  console.log(`\n========== results for ${BASE} ==========`);
  console.log(new Date().toLocaleString());
  for (const [name, result] of browser) console.log(`Browser: ${name.padEnd(14)} ${result}`);
  console.log(`Load: ${USERS} simultaneous users`);
  console.log(`  requests sent      ${load.requests} of ${load.expected}`);
  console.log(`  errors             ${load.errors} (${((100 * load.errors) / load.requests).toFixed(1)}%)`);
  console.log(`  429 rate limited   ${load.limited}`);
  console.log(`  median response    ${load.median} ms`);
  console.log(`  95th percentile    ${load.p95} ms`);
  console.log(`  records saved      ${load.added} added, ${USERS * 2} expected -> ${match ? "MATCH" : "MISMATCH"}`);
  if (load.errors || !match || browser.some(([, r]) => r !== "PASS")) exit = 1;
  console.log(exit ? "\nOVERALL: FAIL (see above)" : "\nOVERALL: PASS");
} catch (err) {
  console.error(`\nStopped: ${err.message}`);
  exit = 1;
}
process.exit(exit);
