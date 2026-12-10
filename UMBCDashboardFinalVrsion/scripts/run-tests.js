// npm test: runs every *-test.mjs file in the project folder, one after another, and fails if any fails.
// The API tests (budget-permissions, signup-roles, guest-view) need nothing running. The browser tests
// (availability, compatibility, scalability, security, stability) open http://localhost:5173, so start
// the website first (npm run dev, or npm run preview -- --port 5173) or they will fail.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const files = readdirSync(root).filter((f) => f.endsWith("-test.mjs")).sort();
if (!files.length) {
  console.error("No *-test.mjs files found.");
  process.exit(1);
}

const results = [];
for (const file of files) {
  console.log(`\n========== ${file} ==========`);
  const started = Date.now();
  const r = spawnSync(process.execPath, [file], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 5 * 60 * 1000 });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  // A non-zero exit fails the file, and so does a "RESULT: FAIL" line (scalability-test.mjs reports
  // its result that way but always exits 0).
  const ok = r.status === 0 && !r.signal && !r.error && !/^\s*RESULT:\s*FAIL\b/m.test(r.stdout || "");
  results.push({ file, ok, code: r.status, secs: ((Date.now() - started) / 1000).toFixed(1) });
}

console.log("\n========== summary ==========");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.file}  (${r.secs}s${r.ok ? "" : `, exit ${r.code}`})`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} test files passed.`);
if (failed.length) process.exit(1);
