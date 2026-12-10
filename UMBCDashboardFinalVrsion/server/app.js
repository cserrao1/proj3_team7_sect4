// The HTTP API. Plain Node http (no framework). Roles are enforced HERE, on every request,
// not just hidden in the interface. SQL lives in repo.js; this file only validates and decides.
import { hashPassword, verifyPassword, newToken, hashToken, parseCookies } from "./auth.js";
import { formatTable } from "./format.js";
import { buildReport, unlistedWarnings, departmentColumn } from "./reports.js";
import { cleanName } from "./repo.js";
import { DEPARTMENTS, GUEST_VIEW, POPULATIONS, SAMPLE_DATA } from "./catalog.js";
import { BUDGET_TYPES, budgetRows, periodLabel, periodOf, periodType } from "./periods.js";

// What each role may do:
//   view = see everything; upload = add documents; edit = change tables and delete documents;
//   view_raw = see raw scan text; manage_users = change other people's roles;
//   budget_view = see budgets (an admin every department; a head or worker only their own, read-only for a worker);
//   budget = set budgets (an admin for any department, a head for their own).
//   manage_catalog = add, rename, deactivate and price departments and resources (the Catalog page).
//   collaborate = use the Collaboration page: message people in channels and directly. (A department
//                 worker only gets General and their own department's channel.)
// There are exactly four roles:
//   admin             everything, including managing user accounts.
//   department_head   everything except managing user accounts.
//   department_worker uploads, and views their own department's pages (read-only, no budgets). Student
//                     names and codes are always "[Redacted]" for them (see IDENTITY_ROLES below).
//   guest             nothing. The website shows a screen of made-up sample data that explains why.
export const PERMISSIONS = {
  admin: ["view", "upload", "edit", "view_raw", "manage_users", "budget_view", "budget", "manage_catalog", "collaborate"],
  department_head: ["view", "upload", "edit", "view_raw", "budget_view", "budget", "collaborate"],
  department_worker: ["view", "upload", "collaborate"],
  guest: [],
};
const ROLES = Object.keys(PERMISSIONS);
// The roles a sign-up may ask for. Admin is never self-chosen (only the very first account is one).
const SIGNUP_ROLES = ["guest", "department_worker", "department_head"];
// Accounts created before the role changes may still carry old names in the database.
const LEGACY_ROLES = { viewer: "department_worker", editor: "department_head" };
// Also: admins don't belong to a department, even if their account had one before a role change.
const withRole = (u) => {
  if (!u) return u;
  const role = LEGACY_ROLES[u.role] || u.role;
  return { ...u, role, department: role === "admin" ? null : u.department };
};
// Who may see students' names and codes: admins and department heads only. Everyone else, and any
// role added later, gets "[Redacted]" for both, in every response (lists, documents, table cells,
// charts, reports and upload warnings). Stored data is never changed.
const IDENTITY_ROLES = new Set(["admin", "department_head"]);
export const canSeeStudentIdentity = (user) => !!user && IDENTITY_ROLES.has(user.role);
const REDACTED = "[Redacted]";
// The value itself for those who may see it; "[Redacted]" for anyone else (empty stays empty).
const shown = (user, value) => (canSeeStudentIdentity(user) || value == null || value === "" ? value : REDACTED);
// Columns that hold a student's name or code: the same header names the report parser
// (server/reports.js) and the upload reader (src/lib/students.js) look for.
const IDENTITY_HEADERS = new Set([
  "studentname", "studentfullname", "fullname", "name", "student",
  "firstname", "studentfirstname", "givenname", "first", "studentfirst",
  "lastname", "studentlastname", "surname", "familyname", "last", "studentlast",
  "studentcode", "code", "studentid", "id", "idcode", "uniquecode", "uniqueid", "5digitcode", "fivedigitcode", "studentnumber",
]);
const isIdentityColumn = (name) => IDENTITY_HEADERS.has(String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""));
// Upload warnings can quote example rows, e.g. "row 3 (Ann Lee, AB1234)".
const redactWarnings = (user, list) =>
  canSeeStudentIdentity(user) ? list : list.map((w) => String(w).replace(/\brow (\d+) \([^)]*\)/g, `row $1 (${REDACTED})`));
// A table from loadTable(), with the name and code columns (and quoted rows in its warnings) hidden.
function redactTable(user, table) {
  if (canSeeStudentIdentity(user)) return table;
  const hide = table.columns.map(isIdentityColumn);
  return {
    ...table,
    warnings: redactWarnings(user, table.warnings),
    rows: table.rows.map((row) => row.map((cell, i) => (hide[i] && cell !== "" && cell != null ? REDACTED : cell))),
  };
}
// The per-student lists inside a resource report.
function redactReport(user, report) {
  if (canSeeStudentIdentity(user)) return report;
  const people = (list) => list.map((x) => ({ ...x, name: shown(user, x.name), code: shown(user, x.code) }));
  return {
    ...report,
    byResource: report.byResource.map((r) => ({ ...r, students: people(r.students) })),
    departmentDetails: report.departmentDetails.map((d) => ({ ...d, students: people(d.students) })),
  };
}

const COOKIE = "sid";
const LIMITS = { tables: 200, columns: 200, rows: 20000, cells: 400000, raw: 200, rawChars: 500000, warnings: 100, students: 5000 };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (message) => new HttpError(400, message);
const keyOf = (name) => name.toLowerCase().slice(0, 64);

// ---------- email confirmation ----------
// The address goes into SMTP commands and headers, so only plain addresses pass (no spaces, line breaks or <>).
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const LINK_HOURS = 24;
const RESEND_WAIT_MS = 60 * 1000;
function readEmail(v) {
  const email = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (email.length > 191 || !EMAIL.test(email)) throw bad("Enter a valid email address, like name@umbc.edu.");
  return email;
}
// Waiting for the link to be clicked. Accounts with no email (made before this, or while it was off) never wait.
const isPending = (u) => !!u?.email && !u.emailVerifiedAt;
const newLink = () => {
  const token = newToken();
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LINK_HOURS * 3600000), sentAt: new Date() };
};

// A date from the database (a Date, or text in UTC) as an ISO string.
const toIso = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v).replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
// Today as YYYY-MM-DD in the server's time zone (for the month-end estimate on the Budgeting page).
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// A money amount: a number (or numeric text) of zero or more, with at most 2 decimal places.
// what: how the error messages name it ("budget", "cost").
function readMoney(v, what, example) {
  const text = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!text || !/^-?\d+(\.\d+)?$/.test(text) || !Number.isFinite(Number(text))) throw bad(`Enter the ${what} as a number, like ${example}.`);
  const n = Number(text);
  if (n < 0) throw bad(`The ${what} amount must be zero or more.`);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw bad("Use at most 2 decimal places (cents).");
  if (n > 9999999999.99) throw bad(`That ${what} is too large.`);
  return n;
}
const readAmount = (v) => readMoney(v, "budget", "1500 or 1500.50");
// A resource's cost per use (the resources.price column is DECIMAL(10,2)).
function readCost(v) {
  const n = readMoney(v, "cost", "12 or 12.50");
  if (n > 99999999.99) throw bad("That cost is too large.");
  return n;
}
// A "big" cost change needs a second confirmation: to or from $0, or a move of 50% or more either way.
export function isBigCostChange(before, after) {
  const a = Number(before), b = Number(after);
  if (a === b) return false;
  if (a === 0 || b === 0) return true;
  return Math.abs(b - a) / a >= 0.5;
}

const parseList = (v) => {
  try {
    const list = JSON.parse(v);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const text = (v, max, what) => {
  if (typeof v !== "string") throw bad(`${what} must be text.`);
  return v.trim().slice(0, max);
};

function readJson(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size <= max) chunks.push(c); // keep draining an oversized body, but don't keep it
    });
    req.on("end", () => {
      if (size > max) return reject(new HttpError(413, "That upload is too large."));
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(bad("That wasn't valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (status === 204) {
    res.writeHead(204, headers);
    return res.end();
  }
  res.writeHead(status, { ...headers, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

// ---------- validation of what the browser sends ----------

function readTable(t, index) {
  if (!t || typeof t !== "object") throw bad("Each table must be an object.");
  if (!Array.isArray(t.columns) || t.columns.length < 1 || t.columns.length > LIMITS.columns) {
    throw bad(`A table needs between 1 and ${LIMITS.columns} columns.`);
  }
  if (!Array.isArray(t.rows) || t.rows.length > LIMITS.rows) {
    throw bad(`A table can have at most ${LIMITS.rows} rows.`);
  }
  const cell = (v) => {
    if (v !== null && typeof v === "object") throw bad("Cells must be plain text or numbers.");
    return String(v ?? "");
  };
  return {
    title: typeof t.title === "string" && t.title.trim() ? t.title.trim().slice(0, 255) : `Table ${index + 1}`,
    columns: t.columns.map((c) => cell(c).slice(0, 255)),
    rows: t.rows.map((r) => {
      if (!Array.isArray(r)) throw bad("Each row must be a list.");
      return r.map(cell);
    }),
    warnings: (Array.isArray(t.warnings) ? t.warnings : []).slice(0, LIMITS.warnings).map((w) => String(w).slice(0, 500)),
  };
}

// Only CSV and Excel (.xlsx) uploads are accepted. (PDF and JSON documents saved earlier still open in
// the viewer; they just can't be uploaded any more.) A config or .env can narrow this list, never widen it.
const UPLOAD_TYPES = ["csv", "xlsx"];
const TYPE_NAMES = { csv: "CSV", xlsx: "Excel" };
const sayTypes = (types) => {
  const names = types.map((t) => TYPE_NAMES[t] || t.toUpperCase());
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

function readUpload(body, cfg) {
  const type = typeof body.type === "string" ? body.type.toLowerCase() : "";
  const allowed = UPLOAD_TYPES.filter((t) => cfg.allowedUploads.includes(t));
  if (!allowed.includes(type)) {
    throw new HttpError(415, `Only ${sayTypes(allowed.length ? allowed : UPLOAD_TYPES)} files can be uploaded.`);
  }
  if (!Array.isArray(body.tables) || body.tables.length < 1 || body.tables.length > LIMITS.tables) {
    throw bad(`A document needs between 1 and ${LIMITS.tables} tables.`);
  }
  const tables = body.tables.map(readTable);
  if (tables.reduce((n, t) => n + t.rows.length * t.columns.length, 0) > LIMITS.cells) {
    throw new HttpError(413, `That document has too many cells (the limit is ${LIMITS.cells.toLocaleString("en-US")}).`);
  }
  // Students come from the name + code typed on the page (optional) and/or from name + code
  // columns in the file. A document needs at least one.
  const students = [];
  const typedName = typeof body.studentName === "string" ? body.studentName.trim() : "";
  const typedCode = typeof body.studentCode === "string" ? body.studentCode.trim().toUpperCase() : "";
  if (typedName || typedCode) {
    if (!typedName) throw bad("Enter the student's name.");
    if (!/^[A-Z]{2}\d{4}$/.test(typedCode)) throw bad("The student's code must be 2 letters followed by 4 numbers (e.g. AB1234).");
    students.push({ name: typedName.slice(0, 255), code: typedCode });
  }
  if (body.students !== undefined && body.students !== null) {
    if (!Array.isArray(body.students) || body.students.length > LIMITS.students) {
      throw bad(`A document can list at most ${LIMITS.students.toLocaleString("en-US")} students.`);
    }
    for (const s of body.students) {
      const name = typeof s?.name === "string" ? s.name.trim() : "";
      const code = typeof s?.code === "string" ? s.code.trim().toUpperCase() : "";
      if (!name || !/^[A-Z]{2}\d{4}$/.test(code)) throw bad("Every student needs a name and a student code (2 letters followed by 4 numbers, e.g. AB1234).");
      students.push({ name: name.slice(0, 255), code });
    }
  }
  if (students.length === 0) {
    throw bad("No student found. Type a student name and code, or include student name and code columns in the file.");
  }

  const rawIn = Array.isArray(body.raw) ? body.raw.slice(0, LIMITS.raw) : [];
  return {
    name: text(body.name, 255, "The file name") || "Untitled",
    students,
    type,
    size: Math.min(1e12, Math.max(0, Math.floor(Number(body.size) || 0))),
    scan: body.scan && typeof body.scan === "object"
      ? { mode: String(body.scan.mode || "").slice(0, 16), model: String(body.scan.model || "").slice(0, 64) }
      : null,
    warnings: (Array.isArray(body.warnings) ? body.warnings : []).slice(0, LIMITS.warnings).map((w) => String(w).slice(0, 500)),
    raw: rawIn.map((r) => ({
      label: String(r?.label ?? "").slice(0, 255),
      ms: Math.max(0, Math.floor(Number(r?.ms) || 0)),
      text: String(r?.text ?? "").slice(0, LIMITS.rawChars),
    })),
    tables,
  };
}

// ---------- the app ----------

export function createApp({ repo, config = {} }) {
  const cfg = {
    allowedUploads: ["csv", "xlsx"],
    cookieSecure: false,
    maxBodyBytes: 30 * 1024 * 1024,
    sessionDays: 7,
    guestView: GUEST_VIEW, // server/catalog.js; a test can pass guestView: false
    // async ({ to, username, token }) that emails the confirmation link; null = email confirmation is off.
    sendVerification: null,
    ...config,
  };
  const can = (user, permission) => !!user && PERMISSIONS[user.role]?.includes(permission);

  async function sessionUser(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    return token ? withRole(await repo.findSession(hashToken(token))) : null;
  }

  function setCookie(res, value, maxAgeSeconds) {
    const parts = [`${COOKIE}=${encodeURIComponent(value)}`, "HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${maxAgeSeconds}`];
    if (cfg.cookieSecure) parts.push("Secure");
    res.setHeader("Set-Cookie", parts.join("; "));
  }

  async function startSession(res, userId) {
    const token = newToken();
    await repo.createSession(hashToken(token), userId, new Date(Date.now() + cfg.sessionDays * 86400000));
    setCookie(res, token, cfg.sessionDays * 86400);
  }

  // A record is active unless the database says otherwise (active = 0).
  const isActive = (r) => r.active === undefined || r.active === null || Number(r.active) === 1;
  // Departments from the database (active or not), or the list in server/catalog.js if the table is somehow empty.
  async function listDepartmentRows() {
    const rows = await repo.listDepartments();
    return rows.length ? rows : DEPARTMENTS.map((name, i) => ({ id: -1 - i, name, active: 1 }));
  }
  async function listDepartmentNames() {
    return (await listDepartmentRows()).map((d) => d.name);
  }
  const normKey = (n) => cleanName(n).toLowerCase();
  // Old names of renamed records: { department: { "<old key>": "Current name" }, resource: { ... } }.
  async function readAliases(departments, resources) {
    const out = { department: {}, resource: {} };
    const byId = { department: new Map(departments.map((d) => [Number(d.id), d.name])), resource: new Map(resources.map((r) => [Number(r.id), r.name])) };
    for (const a of repo.listAliases ? await repo.listAliases() : []) {
      const target = byId[a.kind]?.get(Number(a.target_id));
      if (target) out[a.kind][normKey(a.name)] = target;
    }
    return out;
  }

  // Departments and resources (from the database; admins manage them on the Catalog page).
  // resources / departments: every name, active or not (reports count past data under all of them);
  // activeResources / activeDepartments: only the active ones (what pick lists offer for new data).
  async function readCatalog() {
    const resourceRows = await repo.listResources();
    const departmentRows = await listDepartmentRows();
    return {
      resources: resourceRows.map((r) => r.name),
      values: Object.fromEntries(resourceRows.map((r) => [normKey(r.name), Number(r.price) || 0])),
      departments: departmentRows.map((d) => d.name),
      activeResources: resourceRows.filter(isActive).map((r) => r.name),
      activeDepartments: departmentRows.filter(isActive).map((d) => d.name),
      inactive: { resources: resourceRows.filter((r) => !isActive(r)).map((r) => r.name), departments: departmentRows.filter((d) => !isActive(d)).map((d) => d.name) },
      aliases: await readAliases(departmentRows, resourceRows),
    };
  }

  const isDeptWorker = (u) => u?.role === "department_worker";
  // Which department an upload belongs to: a worker's own; anyone else picks one (or falls back to theirs).
  function resolveUploadDepartment(body, user) {
    const raw = typeof body?.department === "string" ? body.department.trim() : "";
    if (isDeptWorker(user)) {
      if (!user?.department) throw bad("Your account has no assigned department.");
      if (raw && raw.toLowerCase() !== String(user.department).toLowerCase()) {
        throw new HttpError(403, "Department workers can only upload to their own department.");
      }
      return user.department;
    }
    const chosen = raw || (typeof user?.department === "string" ? user.department.trim() : "");
    if (!chosen) throw bad("Choose which department this upload belongs to.");
    return chosen;
  }
  // An upload's department, as the catalog knows it: an old (renamed) name becomes the current one, and a
  // deactivated department takes no new data. A name that isn't on the list is kept as typed (as before).
  function catalogUploadDepartment(department, catalog) {
    const key = normKey(department);
    const name = catalog.aliases.department[key] || catalog.departments.find((n) => normKey(n) === key);
    if (!name) return department;
    if (catalog.inactive.departments.some((n) => normKey(n) === normKey(name))) throw bad(`${name} is deactivated, so it can't take new uploads. Ask an admin.`);
    return name;
  }

  // The department a department worker is limited to (a value that matches nothing if their account has
  // none), or null for admins and heads, who see every department.
  const NO_DEPARTMENT = "\u0000no department";
  const workerScope = (u) => (isDeptWorker(u) ? u.department || NO_DEPARTMENT : null);

  // Every filled-in Department cell must name the department picked for the upload (ignoring case and
  // extra spaces). Blank cells, or no Department column at all, are fine: reports then count those rows
  // under the picked department.
  // An old (renamed) name of the picked department counts as the same department (aliases: the catalog's).
  function checkRowDepartments(tables, department, aliases = {}) {
    const want = department.trim().replace(/\s+/g, " ").toLowerCase();
    const same = (v) => v.toLowerCase() === want || normKey(aliases[normKey(v)] || "") === want;
    const wrong = [];
    for (const t of tables) {
      const col = departmentColumn(t.columns);
      if (col < 0) continue;
      t.rows.forEach((row, i) => {
        const v = String(row[col] ?? "").trim().replace(/\s+/g, " ");
        if (v && !same(v)) wrong.push(`${t.title} row ${i + 1} ("${v}")`);
      });
    }
    if (wrong.length) {
      throw bad(`This upload is for ${department}, but ${wrong.length} row${wrong.length === 1 ? " names" : "s name"} a different department: ` +
        `${wrong.slice(0, 3).join(", ")}${wrong.length > 3 ? "…" : ""}. Fix the Department column, or pick the matching department.`);
    }
  }

  // The resource report (Reports, Finances and department pages, and the spending side of budgets).
  // A department worker's report is limited to their own department, every number in it.
  async function fullReport(user, filter = {}) {
    return redactReport(user, await buildReport(await repo.listAllColumns(), (tableId, cols) => repo.listCells(tableId, cols), await readCatalog(),
      Object.fromEntries((await repo.listGpas()).map((g) => [`${g.name_key}|${g.code}`, Number(g.gpa)])),
      {
        populations: POPULATIONS,
        scopeDepartment: isDeptWorker(user) ? (user.department || "\u0000no department") : null,
        limitToScope: isDeptWorker(user),
        tableDepartments: new Map((await repo.listTableDepartments()).map((t) => [t.table_id, t.department])),
        filter,
        today: localDate(cfg.now ? cfg.now() : new Date()),
      }));
  }

  // ?from=YYYY-MM-DD&to=YYYY-MM-DD&department=...&resource=... (all optional), checked against the lists.
  async function readReportFilter(url, user) {
    const q = (name) => (url.searchParams.get(name) || "").trim();
    const filter = {};
    for (const name of ["from", "to"]) {
      const v = q(name);
      if (!v) continue;
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
        throw bad(`"${name}" must be a date like 2026-11-01.`);
      }
      filter[name] = v;
    }
    if (filter.from && filter.to && filter.from > filter.to) throw bad("The start date is after the end date.");
    if (q("department")) {
      filter.department = await findDepartment(q("department"));
      if (!filter.department) throw bad("Pick a department from the list.");
      if (isDeptWorker(user) && keyOf(filter.department) !== keyOf(user.department || "")) {
        throw new HttpError(403, "You can only see your own department's numbers.");
      }
    }
    if (q("resource")) {
      const catalog = await readCatalog();
      const wanted = catalog.aliases.resource[normKey(q("resource"))] || q("resource");
      filter.resource = catalog.resources.find((n) => keyOf(n) === keyOf(wanted));
      if (!filter.resource) throw bad("Pick a resource from the list.");
    }
    return filter;
  }

  // The activity log. A failure to write it never blocks the action itself.
  async function audit(user, action, detail) {
    try {
      await repo.addAudit({ userId: user?.id ?? null, action, detail: `${user?.name ? `${user.name}: ` : ""}${detail}`.slice(0, 1000) });
    } catch (err) {
      console.error(`Couldn't write the activity log (${err.code || err.message}).`);
    }
  }
  const usd2 = (n) => `$${Number(n).toFixed(2)}`;

  // Departments whose budgets this person may see (write = false) or set (write = true): all of them for an
  // an admin; their own for a head; their own, to see only, for a worker.
  async function budgetDepartments(user, write = false) {
    const all = await listDepartmentNames();
    if (user.role === "admin") return all;
    const own = all.find((n) => keyOf(n) === keyOf(user.department || ""));
    const allowed = user.role === "department_head" || (user.role === "department_worker" && !write);
    if (allowed && own) return [own];
    if (allowed) throw new HttpError(403, "Your account has no department, so there's no budget to show. Ask an admin to set your department.");
    throw new HttpError(403, write ? "Your role can see budgets but not change them." : "Your role can't see budgets.");
  }

  // viewerUser: anyone who can't see student identities gets the file name, student name and code redacted.
  const summary = (d, viewerUser = null) => ({
    id: d.id,
    name: shown(viewerUser, d.name),
    department: d.department || null,
    type: d.file_type,
    size: Number(d.size_bytes),
    scan: d.scan_mode ? { mode: d.scan_mode, model: d.scan_model } : null,
    warnings: redactWarnings(viewerUser, parseList(d.warnings)),
    studentName: shown(viewerUser, d.student_name || null),
    studentCode: shown(viewerUser, d.student_code || null),
    studentCount: Number(d.student_count ?? 0),
    uploadedBy: d.uploaded_by || null,
    uploadedAt: toIso(d.uploaded_at),
    editedBy: d.edited_by || null,
    editedAt: toIso(d.edited_at),
  });

  async function loadTable(tr) {
    const cols = await repo.getColumns(tr.id);
    return {
      id: tr.id,
      title: tr.title,
      warnings: parseList(tr.warnings),
      columns: cols.map((c) => c.name),
      columnTypes: cols.map((c) => ({ type: c.type, unit: c.unit || null })),
      rows: await repo.getRows(tr.id, Number(tr.row_count), cols.length),
    };
  }

  // ---- charts ----
  const KINDS = ["bar", "hbar", "line", "area", "pie", "donut", "scatter"];
  const MAX_SERIES = 4;
  const toInt = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

  // Whatever arrives (query string or JSON) -> { kind, x, y: [..], agg, label }
  function readSpec(raw) {
    const list = Array.isArray(raw.y) ? raw.y : String(raw.y ?? "").split(",");
    const y = [...new Set(list.map(toInt).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, MAX_SERIES);
    const label = toInt(raw.label);
    return {
      kind: KINDS.includes(raw.kind) ? raw.kind : "bar",
      x: toInt(raw.x),
      y,
      agg: ["sum", "avg"].includes(raw.agg) ? raw.agg : "none",
      label: Number.isInteger(label) && label >= 0 ? label : null,
    };
  }

  // Everything a chart needs, read from the typed cells. Throws a plain-English error if the
  // chosen columns can't make that chart (the person sees the message).
  async function chartData(tableId, spec, user = null) {
    const cols = await repo.getColumns(tableId);
    if (!cols.length) throw new HttpError(404, "Table not found.");
    const hidden = (i) => !canSeeStudentIdentity(user) && Number.isInteger(i) && cols[i] && isIdentityColumn(cols[i].name);
    // A name or code column can't be charted as values by someone who can't see them; as labels it shows "[Redacted]".
    if (spec.y.some(hidden) || (spec.kind === "scatter" && hidden(spec.x))) {
      throw new HttpError(403, "Student names and codes are hidden for your role, so that column can't be charted.");
    }
    if (!Number.isInteger(spec.x) || !cols[spec.x]) throw bad("Pick a column for the labels.");
    if (spec.y.length === 0) throw bad("Pick at least one numeric column to chart.");
    for (const c of spec.y) {
      if (!cols[c]) throw bad("One of the chosen columns doesn't exist in this table.");
      if (cols[c].type !== "number") throw bad(`"${cols[c].name}" isn't a numeric column, so it can't be charted.`);
    }

    if (spec.kind === "scatter") {
      if (cols[spec.x].type !== "number") throw bad(`A scatter plot needs a numeric X column, and "${cols[spec.x].name}" isn't numeric.`);
      const rows = await repo.points(tableId, spec.x, spec.y[0], spec.label ?? -1);
      return {
        kind: "scatter",
        xName: cols[spec.x].name,
        yName: cols[spec.y[0]].name,
        xUnit: cols[spec.x].unit || null,
        yUnit: cols[spec.y[0]].unit || null,
        points: rows.map((r) => ({ x: Number(r.x), y: Number(r.y), label: r.label == null ? null : hidden(spec.label) ? REDACTED : String(r.label) })),
      };
    }

    // One query per value column, lined up by label (or by row when not combining).
    const order = new Map(); // key -> { label, first }
    const perSeries = [];
    for (const c of spec.y) {
      const rows = await repo.series(tableId, spec.x, c, spec.agg);
      const values = new Map();
      for (const r of rows) {
        const key = spec.agg === "none" ? Number(r.first_row) : String(r.label);
        const first = Number(r.first_row);
        if (!order.has(key) || first < order.get(key).first) order.set(key, { label: String(r.label), first });
        values.set(key, Number(r.value));
      }
      perSeries.push(values);
    }
    const keys = [...order.keys()].sort((a, b) => order.get(a).first - order.get(b).first);
    return {
      kind: spec.kind,
      xName: cols[spec.x].name,
      agg: spec.agg,
      labels: keys.map((k) => (hidden(spec.x) ? REDACTED : order.get(k).label)),
      series: spec.y.map((c, i) => ({
        name: cols[c].name,
        unit: cols[c].unit || null,
        values: keys.map((k) => (perSeries[i].has(k) ? perSeries[i].get(k) : null)),
      })),
    };
  }
  const parseObject = (v) => {
    try {
      const o = JSON.parse(v);
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  };

  // A dummy hash so "no such user" takes as long as "wrong password".
  const dummy = hashPassword("not-a-real-password");

  // ---- route table: [method, pattern, permission needed (null = anyone), handler] ----
  // What the browser is told about a person (never the password hash).
  const publicUser = (u) => ({
    name: u.name,
    role: u.role,
    fullName: u.fullName || null,
    department: u.role === "admin" ? null : u.department || null,
    requestedRole: u.requestedRole || null, // "department_head" while a head request waits for an admin
  });

  // Collaboration: the list of channels, and a stored message in the shape the website receives.
  // A department worker only gets General and their own department's channel; admins and heads get them all.
  const collabChannels = async (user) => {
    const departments = (await readCatalog()).activeDepartments;
    const mine = isDeptWorker(user) ? departments.filter((d) => keyOf(d) === keyOf(user.department || "")) : departments;
    return ["General", ...mine];
  };
  const messageOut = (r, me) => ({
    id: r.id,
    from: r.sender_id == null ? null : { name: r.username, fullName: r.full_name || null },
    body: r.body,
    at: new Date(r.created_at).toISOString(),
    mine: r.sender_id === me.id,
  });

  // Refuses to take away the last admin (by demoting or removing them).
  async function keepAnAdmin(target, action) {
    if (target.role === "admin" && (await repo.countAdmins()) <= 1) {
      throw new HttpError(409, `${target.name} is the last admin, so they can't be ${action}. Make someone else an admin first.`);
    }
  }

  // The listed department name matching `value` (ignoring case; an old, renamed name finds the current one),
  // or null. activeOnly: only departments that take new data (sign-up, assigning someone, manual entries).
  async function findDepartment(value, { activeOnly = false } = {}) {
    if (typeof value !== "string" || !value.trim()) return null;
    const catalog = await readCatalog();
    const name = catalog.aliases.department[normKey(value)] || value;
    const list = activeOnly ? catalog.activeDepartments : catalog.departments;
    return list.find((n) => keyOf(n) === keyOf(name.trim())) || null;
  }

  // ---- the catalog: names, renames, deactivation ----
  // Names that mean something else in reports and can't be given to a department or resource.
  const RESERVED_NAMES = new Set(["other (not on the list)", "(no department)", "(no date)"]);
  function readCatalogName(v, kind) {
    if (typeof v !== "string") throw bad(`Enter the ${kind}'s name.`);
    const name = cleanName(v);
    if (name.length < 2) throw bad(`The ${kind} name must be at least 2 characters.`);
    if (name.length > 100) throw bad(`Keep the ${kind} name to 100 characters or fewer.`);
    if (/[\u0000-\u001f\u007f]/.test(name)) throw bad("That name isn't allowed.");
    if (RESERVED_NAMES.has(name.toLowerCase())) throw bad(`"${name}" is used by the reports. Pick another name.`);
    return name;
  }
  const catalogRows = (kind) => (kind === "resource" ? repo.listResources() : repo.listDepartments());
  const conflictError = (kind, name, conflict) => new HttpError(409, conflict === "alias"
    ? `"${name}" is an old name of another ${kind}, so it can't be reused (old uploads still count under it). Pick another name.`
    : `There's already a ${kind} called "${name}".`);

  // Rename and/or (de)activate one department or resource: { name?, active? }. Returns its new state.
  // A rename keeps the old name as an alias (old uploads keep counting under the record); a department's
  // accounts, documents and budgets move to the new name. The last active one of a kind can't be deactivated.
  async function changeCatalogItem(kind, id, body, user) {
    if (body.name === undefined && body.active === undefined) throw bad("Nothing to change.");
    if (body.active !== undefined && typeof body.active !== "boolean") throw bad("active must be true or false.");
    const name = body.name === undefined ? null : readCatalogName(body.name, kind);
    const rows = await catalogRows(kind);
    const cur = rows.find((r) => Number(r.id) === id);
    if (!cur) throw new HttpError(404, `No such ${kind}.`);
    if (body.active === false && isActive(cur) && rows.filter(isActive).length <= 1) {
      throw new HttpError(409, `"${cur.name}" is the last active ${kind}. Add or reactivate another one first.`);
    }
    const out = { id, name: cur.name, active: isActive(cur), renamedFrom: null };
    if (name !== null) {
      let r;
      try {
        r = await repo.renameCatalogItem(kind, id, name);
      } catch (err) {
        // e.g. a leftover budget already stored under the new name for the same period (nothing was changed)
        if (err.code === "ER_DUP_ENTRY") throw new HttpError(409, `Something is already stored under "${name}" (for example a budget for the same period), so nothing was renamed.`);
        throw err;
      }
      if (r.missing) throw new HttpError(404, `No such ${kind}.`);
      if (r.conflict) throw conflictError(kind, name, r.conflict);
      if (r.before !== r.after) {
        const moved = kind === "department"
          ? `; moved ${r.moved.users} account${r.moved.users === 1 ? "" : "s"}, ${r.moved.documents} document${r.moved.documents === 1 ? "" : "s"} and ${r.moved.budgets} budget${r.moved.budgets === 1 ? "" : "s"}`
          : "";
        await audit(user, `${kind}.rename`, `renamed the ${kind} "${r.before}" to "${r.after}" (uploads that say "${r.before}" now count as "${r.after}"${moved})`);
        out.renamedFrom = r.before;
        out.moved = r.moved;
      }
      out.name = r.after;
    }
    if (body.active !== undefined && body.active !== out.active) {
      const r = await repo.setCatalogActive(kind, id, body.active);
      if (!r) throw new HttpError(404, `No such ${kind}.`);
      await audit(user, `${kind}.${body.active ? "reactivate" : "deactivate"}`, body.active
        ? `reactivated the ${kind} "${out.name}"`
        : `deactivated the ${kind} "${out.name}" (hidden from pick lists; its past data still counts)`);
      out.active = body.active;
    }
    return out;
  }

  // The account matching a username and password, or a 401.
  async function checkPassword(body) {
    const name = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!name || !password) throw bad("Enter your username and password.");
    const row = await repo.findUserByKey(keyOf(name));
    const ok = row ? await verifyPassword(password, row.hash) : (await verifyPassword(password, await dummy), false);
    if (!ok) throw new HttpError(401, "Incorrect username or password.");
    return row;
  }

  // A sign-up nobody confirmed before its link expired no longer holds its username or email.
  async function dropExpiredSignup(row) {
    if (row && isPending(row) && row.role !== "admin" && new Date(row.verifyExpiresAt) <= new Date()) {
      await repo.deleteUserByKey(keyOf(row.name));
    }
  }

  async function claimEmail(email) {
    await dropExpiredSignup(await repo.findUserByEmail(email));
    if (await repo.findUserByEmail(email)) throw new HttpError(409, "That email already has an account. Try logging in instead.");
  }

  const routes = [
    ["GET", /^\/api\/health$/, null, async () => {
      await repo.ping();
      return { ok: true };
    }],

    ["GET", /^\/api\/auth\/me$/, null, async ({ user }) => ({
      user: user ? publicUser(user) : null,
    })],

    ["POST", /^\/api\/auth\/signup$/, null, async ({ res, body }) => {
      const name = typeof body.username === "string" ? body.username.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (name.length < 3) throw bad("Username must be at least 3 characters.");
      if (name.length > 64 || /[\u0000-\u001f]/.test(name)) throw bad("That username isn't allowed.");
      if (password.length < 8) throw bad("Password must be at least 8 characters.");
      if (password.length > 200) throw bad("That password is too long.");

      // The very first account ever becomes the admin (no role, name or department needed).
      // Everyone after is a department worker; asking for Department head only files a request
      // that an admin approves on the Users page. Admin can never be chosen.
      const first = (await repo.countUsers()) === 0;
      let role = "admin";
      let requestedRole = null;
      let fullName = null;
      let department = null;
      const typedName = typeof body.fullName === "string" ? body.fullName.trim().replace(/\s+/g, " ") : "";
      if (typedName && (typedName.length > 100 || /[\u0000-\u001f]/.test(typedName))) throw bad("That name isn't allowed.");
      if (first) {
        fullName = typedName || null;
      } else {
        const asked = body.role === undefined || body.role === null || body.role === "" ? "department_worker" : LEGACY_ROLES[body.role] || body.role;
        if (asked === "admin") throw new HttpError(403, "You can't sign up as an admin. Ask an admin to change your role.");
        if (!SIGNUP_ROLES.includes(asked)) throw bad("Pick Guest, Department worker or Department head.");
        // Guest and Department worker take effect at once. Department head is a request an admin approves.
        role = asked === "guest" ? "guest" : "department_worker";
        requestedRole = asked === "department_head" ? "department_head" : null;
        if (typedName.length < 2) throw bad("Enter your name.");
        fullName = typedName;
        // A guest isn't part of the organization, so they have no department.
        if (role !== "guest") {
          department = await findDepartment(body.department, { activeOnly: true });
          if (!department) throw bad("Pick your department from the list.");
        }
      }

      // With email confirmation on, the account can't log in until the emailed link is used. The first
      // account is exempt, so a mail problem can never lock everyone out of a new install.
      const confirm = !first && !!cfg.sendVerification;
      const email = confirm ? readEmail(body.email) : null;
      let link = null;
      if (confirm) {
        await dropExpiredSignup(await repo.findUserByKey(keyOf(name)));
        await claimEmail(email);
        link = newLink();
      }

      const id = await repo.createUser({
        name, key: keyOf(name), hash: await hashPassword(password), role, fullName, department, requestedRole,
        email, verifyTokenHash: link?.tokenHash ?? null, verifyExpiresAt: link?.expiresAt ?? null, verifySentAt: link?.sentAt ?? null,
      });
      if (!id) throw new HttpError(409, "That username is already taken. Try logging in instead.");
      if (confirm) {
        try {
          await cfg.sendVerification({ to: email, username: name, token: link.token });
        } catch (err) {
          console.error(`Couldn't send a confirmation email: ${err.message}`);
          await repo.deleteUserByKey(keyOf(name)); // so they can simply sign up again
          throw new HttpError(502, "We couldn't send the confirmation email, so no account was created. Check the address and try again, or contact an admin.");
        }
        return [201, { needsVerification: true, email }];
      }
      await startSession(res, id);
      return [201, { user: publicUser({ name, role, fullName, department, requestedRole }) }];
    }],

    ["POST", /^\/api\/auth\/login$/, null, async ({ res, body }) => {
      const row = await checkPassword(body);
      if (isPending(row)) {
        const err = new HttpError(403, "Confirm your email before logging in: open the link we sent you.");
        err.extra = { needsVerification: true, email: row.email };
        throw err;
      }
      await startSession(res, row.id);
      return { user: publicUser(withRole(row)) };
    }],

    // The "Confirm my email" button on the page the emailed link opens. It doesn't log anyone in.
    // Using the same link twice is fine.
    ["POST", /^\/api\/auth\/verify-email$/, null, async ({ body }) => {
      const token = typeof body.token === "string" ? body.token : "";
      const row = token && token.length <= 100 ? await repo.findUserByVerifyToken(hashToken(token)) : null;
      if (!row || (isPending(row) && new Date(row.verifyExpiresAt) <= new Date())) {
        throw bad("That link is invalid or has expired. Log in to get a new one.");
      }
      if (isPending(row)) await repo.markEmailVerified(row.id);
      return { username: row.name };
    }],

    // A new link for an account still waiting: { username, password, email? }. email fixes a mistyped
    // address. The password is required, so nobody else can send mail or redirect the link.
    ["POST", /^\/api\/auth\/resend-verification$/, null, async ({ body }) => {
      const row = await checkPassword(body);
      if (!isPending(row)) throw new HttpError(409, "That account is already confirmed. You can log in.");
      if (!cfg.sendVerification) throw new HttpError(503, "This server can't send email right now. Ask an admin to confirm your account.");
      const email = body.email === undefined || body.email === "" ? row.email : readEmail(body.email);
      const wait = new Date(row.verifySentAt).getTime() + RESEND_WAIT_MS - Date.now();
      if (wait > 0) throw new HttpError(429, `Please wait ${Math.ceil(wait / 1000)} seconds before asking for another email.`);
      if (email !== row.email) await claimEmail(email);
      const link = newLink();
      await repo.setVerification(row.id, { email, ...link });
      try {
        await cfg.sendVerification({ to: email, username: row.name, token: link.token });
      } catch (err) {
        console.error(`Couldn't send a confirmation email: ${err.message}`);
        throw new HttpError(502, "We couldn't send the email. Try again in a minute, or contact an admin.");
      }
      return { email };
    }],

    ["POST", /^\/api\/auth\/logout$/, null, async ({ req, res }) => {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (token) await repo.deleteSession(hashToken(token));
      setCookie(res, "", 0);
      return [204];
    }],

    // ---- admin: users ----
    ["GET", /^\/api\/users$/, "manage_users", async () => ({
      users: (await repo.listUsers()).map((u) => ({
        ...publicUser(withRole(u)),
        ...(u.email ? { email: u.email, emailPending: isPending(u) } : {}),
      })),
    })],

    // For someone whose email never arrived: an admin confirms the account by hand.
    ["POST", /^\/api\/users\/([^/]+)\/confirm-email$/, "manage_users", async ({ params, user }) => {
      const target = await repo.findUserByKey(keyOf(params[0]));
      if (!target) throw new HttpError(404, "User not found.");
      if (!isPending(target)) throw new HttpError(409, "This account isn't waiting for email confirmation.");
      await repo.markEmailVerified(target.id);
      await audit(user, "user.confirm-email", `confirmed ${target.name}'s email by hand (${target.email})`);
      return { ok: true };
    }],

    // Change someone's role and/or department: { role?, department? }.
    // Admin clears the department; Department head / worker need one of the listed departments.
    ["PATCH", /^\/api\/users\/([^/]+)$/, "manage_users", async ({ params, body, user }) => {
      const key = keyOf(params[0]);
      if (body.role === undefined && body.department === undefined) throw bad("Nothing to change.");
      if (body.role !== undefined && !ROLES.includes(body.role)) throw bad("Unknown role.");
      if (key === keyOf(user.name)) throw new HttpError(409, "You can't change your own role or department.");
      const target = withRole(await repo.findUserByKey(key));
      if (!target) throw new HttpError(404, "User not found.");

      const role = body.role ?? target.role;
      if (role !== "admin") await keepAnAdmin(target, "demoted");
      let department = null;
      let requestedRole = target.requestedRole || null;
      if (role === "admin") {
        if (body.department) throw bad("Admins don't belong to a department.");
        requestedRole = null;
      } else {
        if (body.department !== undefined && body.department !== null && body.department !== "") {
          department = await findDepartment(body.department, { activeOnly: true });
          if (!department) throw bad("Pick a department from the list.");
        } else {
          department = await findDepartment(target.department); // keep theirs, if it's still on the list
        }
        // Guests don't belong to a department; everyone else must have one.
        if (!department && role !== "guest") throw bad("Choose a department for this person first.");
      }
      if (body.role !== undefined && body.role !== target.role) requestedRole = null; // a role change settles any request
      await repo.updateUser(key, { role, department, requestedRole });
      const changes = [];
      if (role !== target.role) changes.push(`role ${target.role} -> ${role}`);
      if ((department || null) !== (target.department || null)) changes.push(`department ${target.department || "none"} -> ${department || "none"}`);
      if (changes.length) await audit(user, role !== target.role ? "user.role" : "user.department", `changed ${target.name}: ${changes.join(", ")}`);
      return { user: publicUser({ ...target, role, department, requestedRole }) };
    }],

    // One-click approval of a pending Department head request.
    ["POST", /^\/api\/users\/([^/]+)\/approve-head$/, "manage_users", async ({ params, user }) => {
      const key = keyOf(params[0]);
      const target = withRole(await repo.findUserByKey(key));
      if (!target) throw new HttpError(404, "User not found.");
      if (target.requestedRole !== "department_head") throw new HttpError(409, "This account has no pending Department head request.");
      const department = await findDepartment(target.department);
      if (!department) throw bad("Choose a department for this person first.");
      await repo.updateUser(key, { role: "department_head", department, requestedRole: null });
      await audit(user, "user.approve-head", `approved ${target.name}'s Department head request (${department})`);
      return { user: publicUser({ ...target, role: "department_head", department, requestedRole: null }) };
    }],

    // Decline a pending Department head request: the account stays a department worker.
    ["POST", /^\/api\/users\/([^/]+)\/decline-head$/, "manage_users", async ({ params, user }) => {
      const key = keyOf(params[0]);
      const target = withRole(await repo.findUserByKey(key));
      if (!target) throw new HttpError(404, "User not found.");
      if (target.requestedRole !== "department_head") throw new HttpError(409, "This account has no pending Department head request.");
      await repo.updateUser(key, { role: target.role, department: target.department || null, requestedRole: null });
      await audit(user, "user.decline-head", `declined ${target.name}'s Department head request; they stay ${target.role}`);
      return { user: publicUser({ ...target, requestedRole: null }) };
    }],

    ["DELETE", /^\/api\/users\/([^/]+)$/, "manage_users", async ({ params, user }) => {
      const key = keyOf(params[0]);
      if (key === keyOf(user.name)) throw new HttpError(409, "You can't remove your own account.");
      const target = withRole(await repo.findUserByKey(key));
      if (!target) throw new HttpError(404, "User not found.");
      await keepAnAdmin(target, "removed");
      await repo.deleteUserByKey(key);
      await audit(user, "user.remove", `removed the account ${target.name} (${target.role})`);
      return [204];
    }],

    // ---- documents ----
    ["GET", /^\/api\/documents$/, "view", async ({ user }) => {
      const rows = await repo.listDocuments(workerScope(user));
      return {
        documents: rows.map((d) => ({ ...summary(d, user), tableCount: Number(d.table_count), rowCount: Number(d.row_count) })),
      };
    }],

    ["POST", /^\/api\/documents$/, "upload", async ({ body, user }) => {
      const upload = readUpload(body, cfg);
      const catalog = await readCatalog();
      upload.department = catalogUploadDepartment(resolveUploadDepartment(body, user), catalog);
      checkRowDepartments(upload.tables, upload.department, catalog.aliases.department);
      const formatted = { ...upload, tables: upload.tables.map((t) => formatTable(t)) };
      // Flag resource / department names that aren't on the lists (the upload still goes through).
      for (const t of formatted.tables) formatted.warnings.push(...unlistedWarnings(t, catalog));
      formatted.warnings = formatted.warnings.slice(0, LIMITS.warnings);
      const id = await repo.insertDocument(formatted, user.id);
      const rowCount = formatted.tables.reduce((n, t) => n + (t.rows?.length || 0), 0);
      await audit(user, "document.upload", `uploaded "${formatted.name}" to ${formatted.department} (${formatted.tables.length} table${formatted.tables.length === 1 ? "" : "s"}, ${rowCount} rows, ${formatted.studentCount || 0} students)`);
      // Someone who can only upload gets a bare "saved": an id or student count would show what is already stored.
      if (!can(user, "view")) return [201, { ok: true }];
      return [201, { id, newStudents: formatted.newStudents || 0, studentCount: formatted.studentCount || 0 }];
    }],

    // One record typed in by hand (merged from Charles's v24, adapted): student name, student code
    // (2 letters + 4 digits), department and resource from the catalog lists, and a date (today by default).
    // Admins may pick any department; heads and workers only their own. A department worker gets nothing
    // back about what is already stored (not even whether the student was new).
    ["POST", /^\/api\/entries$/, "upload", async ({ body, user }) => {
      const name = typeof body.studentName === "string" ? body.studentName.trim().replace(/\s+/g, " ") : "";
      if (!name) throw bad("Enter the student's name.");
      if (name.length > 255 || /[\u0000-\u001f]/.test(name)) throw bad("That name isn't allowed.");
      const code = typeof body.studentCode === "string" ? body.studentCode.trim().toUpperCase() : "";
      if (!/^[A-Z]{2}\d{4}$/.test(code)) throw bad("The student code must be 2 letters followed by 4 numbers (e.g. AB1234).");

      const catalog = await readCatalog();
      // Only active departments and resources take new records; an old (renamed) name finds the current one.
      const pick = (list, value, kind) => {
        const raw = typeof value === "string" ? value.trim() : "";
        const wanted = raw ? keyOf(catalog.aliases[kind][normKey(raw)] || raw) : "";
        return wanted ? list.find((n) => keyOf(n) === wanted) || null : null;
      };
      let department;
      if (user.role === "admin") {
        department = pick(catalog.activeDepartments, body.department, "department");
        if (!department) throw bad("Pick a department from the list.");
      } else {
        const own = pick(catalog.departments, user.department || "", "department");
        if (!own) throw new HttpError(403, "Your account has no department. Ask an admin to set one.");
        if (body.department !== undefined && body.department !== null && body.department !== "" && pick(catalog.departments, body.department, "department") !== own) {
          throw new HttpError(403, "You can only enter records for your own department.");
        }
        if (!catalog.activeDepartments.includes(own)) throw new HttpError(403, `${own} is deactivated, so it can't take new records. Ask an admin.`);
        department = own;
      }
      const resource = pick(catalog.activeResources, body.resource, "resource");
      if (!resource) throw bad("Pick a resource from the list.");

      const date = typeof body.date === "string" && body.date.trim() ? body.date.trim() : localDate(new Date());
      const parsed = new Date(`${date}T00:00:00Z`);
      const year = Number(date.slice(0, 4));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || year < 2000 || year > 2100) {
        throw bad("Enter a valid date.");
      }

      let result;
      try {
        result = await repo.addManualEntry({ name, code, resource, department, date }, user.id);
      } catch (err) {
        if (err.code === "LOCK_TIMEOUT") throw new HttpError(503, "Too many entries are being saved right now. Try again in a moment.");
        throw err;
      }
      await audit(user, "entry.add", `entered a record by hand: ${resource}, ${department}, ${date}`);
      if (isDeptWorker(user) || !can(user, "view")) return [201, { ok: true }]; // nothing back about what is already stored
      return [201, { ok: true, newStudent: result.newStudent }];
    }],

    // Every unique student (name + student code, e.g. AB1234) saved so far.
    ["GET", /^\/api\/students$/, "view", async ({ user }) => ({
      students: (await repo.listStudents(workerScope(user))).map((s) => ({
        id: s.id,
        name: shown(user, s.name),
        code: shown(user, s.code),
        gpa: s.gpa == null ? null : Number(s.gpa),
        documentCount: Number(s.document_count),
        addedAt: toIso(s.created_at),
        lastUploadAt: toIso(s.last_upload_at),
      })),
    })],

    // The documents one student appears in.
    ["GET", /^\/api\/students\/(\d+)\/documents$/, "view", async ({ params, user }) => ({
      documents: (await repo.listStudentDocuments(Number(params[0]), workerScope(user))).map((d) => ({
        id: d.id, name: shown(user, d.name), type: d.file_type, uploadedAt: toIso(d.uploaded_at),
      })),
    })],

    ["GET", /^\/api\/documents\/(\d+)$/, "view", async ({ params, user }) => {
      const id = Number(params[0]);
      const doc = await repo.getDocument(id);
      // A department worker can only open documents from their own department (404, so ids don't leak).
      if (!doc || (isDeptWorker(user) && String(doc.department || "").toLowerCase() !== String(user.department || "").toLowerCase())) {
        throw new HttpError(404, "Document not found.");
      }
      const tables = [];
      for (const tr of await repo.listTables(id)) tables.push(redactTable(user, await loadTable(tr)));
      const students = (await repo.listDocumentStudents(id)).map((s) => ({ id: s.id, name: shown(user, s.name), code: shown(user, s.code) }));
      return { ...summary(doc, user), students, tables };
    }],

    ["DELETE", /^\/api\/documents\/(\d+)$/, "edit", async ({ params, user }) => {
      const id = Number(params[0]);
      const doc = await repo.getDocument(id);
      if (!doc) throw new HttpError(404, "Document not found.");
      await repo.deleteDocument(id);
      await audit(user, "document.delete", `deleted "${doc.name}" (document ${id}, ${doc.department || "no department"})`);
      return [204];
    }],

    ["PUT", /^\/api\/documents\/(\d+)\/tables\/(\d+)$/, "edit", async ({ params, body, user }) => {
      const [docId, tableId] = params.map(Number);
      if (!(await repo.getDocument(docId))) throw new HttpError(404, "Document not found.");
      const input = readTable({ title: "x", columns: body.columns, rows: body.rows }, 0);
      const done = await repo.replaceTable(docId, tableId, formatTable(input), user.id);
      if (!done) throw new HttpError(404, "Table not found in that document.");
      await audit(user, "document.edit", `edited a table in document ${docId} (${input.rows?.length ?? 0} rows)`);
      const tr = (await repo.listTables(docId)).find((t) => t.id === tableId);
      const meta = await repo.getDocument(docId);
      return { table: redactTable(user, await loadTable(tr)), editedBy: meta.edited_by || null, editedAt: toIso(meta.edited_at) };
    }],

    // What the scanner returned before cleanup: admins only.
    ["GET", /^\/api\/documents\/(\d+)\/raw$/, "view_raw", async ({ params }) => {
      const id = Number(params[0]);
      if (!(await repo.getDocument(id))) throw new HttpError(404, "Document not found.");
      return { raw: (await repo.getRaw(id)).map((r) => ({ label: r.label, ms: Number(r.ms), text: r.text })) };
    }],

    // ---- chart data: any chart type, computed from the typed cells in SQL ----
    ["GET", /^\/api\/tables\/(\d+)\/series$/, "view", async ({ params, url, user }) => {
      // A department worker can only chart tables from their own department's documents (404, so ids don't leak).
      const scope = workerScope(user);
      if (scope !== null) {
        const owner = (await repo.listTableDepartments()).find((t) => Number(t.table_id) === Number(params[0]));
        if (!owner || String(owner.department || "").toLowerCase() !== scope.toLowerCase()) throw new HttpError(404, "Table not found.");
      }
      const q = url.searchParams;
      return chartData(Number(params[0]), readSpec({ kind: q.get("kind"), x: q.get("x"), y: q.get("y"), agg: q.get("agg"), label: q.get("label") }), user);
    }],

    // The department names (from server/catalog.js): the sidebar makes a page for each, and the sign-up form lists them.
    // Public on purpose (names only), because people pick one before they have an account.
    // hasUsers: only whether any account exists (the sign-up page uses it for the first-account note).
    // Only active names: these lists are what pick lists offer for new data.
    ["GET", /^\/api\/catalog$/, null, async () => {
      const catalog = await readCatalog();
      return {
      departments: catalog.activeDepartments,
      resources: catalog.activeResources, // names only, never values
      sampleData: SAMPLE_DATA,
      hasUsers: (await repo.countUsers()) > 0,
      guestView: cfg.guestView === true,
      ...(cfg.sendVerification ? { emailVerification: true } : {}), // the sign-up form then asks for an email
      };
    }],

    // The guest page (no login): totals only. Every count here is a sum over many rows; nothing
    // about a student, a document or money is included. Off (404) when GUEST_VIEW is false.
    ["GET", /^\/api\/public\/summary$/, null, async () => {
      if (cfg.guestView !== true) throw new HttpError(404, "Not found.");
      const report = await fullReport(null);
      const counts = (items) => items.map((i) => ({ name: String(i.name), uses: Number(i.uses) || 0 }));
      return {
        sampleData: SAMPLE_DATA === true,
        totalUses: Number(report.totals.uses) || 0,
        byMonth: counts(report.byMonth),
        byResource: counts(report.byResource),
        byDepartment: counts(report.byDepartment),
      };
    }],

    // Resource usage numbers for the Dashboard, Departments and Reports pages.
    // The reach / repeat-use measures (`reach`) are limited to a department worker's own department.
    ["GET", /^\/api\/reports\/resources$/, "view", async ({ user, url }) => fullReport(user, await readReportFilter(url, user))],

    // ---- admin: the activity log (latest 200, optionally searched) ----
    ["GET", /^\/api\/audit$/, "manage_users", async ({ url }) => {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
      return {
        entries: (await repo.listAudit({ q, limit: 200 })).map((e) => ({
          id: e.id,
          at: toIso(e.created_at),
          user: e.username || (e.user_id == null ? "command line" : "removed user"),
          action: e.action,
          detail: e.detail || "",
        })),
      };
    }],

    // ---- admin: the catalog (departments and resources, with each resource's cost per use) ----
    ["GET", /^\/api\/admin\/catalog$/, "manage_catalog", async ({ user }) => {
      const report = await fullReport(user);
      const uses = new Map(report.byResource.map((r) => [keyOf(r.name), r.uses]));
      const deptUses = new Map(report.byDepartment.map((d) => [keyOf(d.name), d.uses]));
      const aliases = repo.listAliases ? await repo.listAliases() : [];
      const oldNames = (kind, id) => aliases.filter((a) => a.kind === kind && Number(a.target_id) === Number(id)).map((a) => a.name);
      return {
        resources: (await repo.listResources()).map((r) => ({
          id: r.id, name: r.name, price: Number(r.price) || 0, active: isActive(r), aliases: oldNames("resource", r.id), uses: uses.get(keyOf(r.name)) || 0,
        })),
        departments: (await repo.listDepartments()).map((d) => ({
          id: d.id, name: d.name, active: isActive(d), aliases: oldNames("department", d.id), uses: deptUses.get(keyOf(d.name)) || 0,
        })),
      };
    }],

    // Add a department: { name }.
    ["POST", /^\/api\/admin\/departments$/, "manage_catalog", async ({ body, user }) => {
      const name = readCatalogName(body.name, "department");
      const r = await repo.addCatalogItem("department", name);
      if (r.conflict) throw conflictError("department", name, r.conflict);
      await audit(user, "department.add", `added the department "${name}"`);
      return [201, { id: r.id, name, active: true }];
    }],

    // Add a resource: { name, price } (price = its cost per use, checked like any cost).
    ["POST", /^\/api\/admin\/resources$/, "manage_catalog", async ({ body, user }) => {
      const name = readCatalogName(body.name, "resource");
      if (body.price === undefined) throw bad("Enter the cost per use (0 is allowed).");
      const price = readCost(body.price);
      const r = await repo.addCatalogItem("resource", name, price);
      if (r.conflict) throw conflictError("resource", name, r.conflict);
      await audit(user, "resource.add", `added the resource "${name}" at ${usd2(price)} per use`);
      return [201, { id: r.id, name, price, active: true }];
    }],

    // Rename and/or deactivate / reactivate a department: { name?, active? }.
    ["PATCH", /^\/api\/admin\/departments\/(\d+)$/, "manage_catalog", async ({ params, body, user }) =>
      changeCatalogItem("department", Number(params[0]), body, user)],

    // Change one resource's cost per use: { price, confirm? }. A big change (see isBigCostChange) is refused
    // with 409 and needsConfirm until it's sent again with confirm: true. Every change goes in the activity log.
    // Or { name?, active? } to rename and/or deactivate / reactivate it (a cost is changed on its own).
    ["PATCH", /^\/api\/admin\/resources\/(\d+)$/, "manage_catalog", async ({ params, body, user }) => {
      const id = Number(params[0]);
      if (body.price === undefined) return changeCatalogItem("resource", id, body, user);
      if (body.name !== undefined || body.active !== undefined) throw bad("Change the cost on its own, then the name or status.");
      const price = readCost(body.price);
      const current = (await repo.listResources()).find((r) => Number(r.id) === id);
      if (!current) throw new HttpError(404, "No such resource.");
      const before = Number(current.price) || 0;
      if (before === price) return { id, name: current.name, price, before, changed: false };
      if (isBigCostChange(before, price) && body.confirm !== true) {
        const uses = (await fullReport(user)).byResource.find((r) => keyOf(r.name) === keyOf(current.name))?.uses || 0;
        const err = new HttpError(409, `Changing ${current.name} from ${usd2(before)} to ${usd2(price)} is a big change. Confirm to save it.`);
        err.extra = { needsConfirm: true, before, price, uses, totalChange: Math.round(uses * (price - before) * 100) / 100 };
        throw err;
      }
      const saved = await repo.setResourcePrice(id, price);
      if (!saved) throw new HttpError(404, "No such resource.");
      await audit(user, "resource.cost", `changed the cost of ${saved.name} from ${usd2(saved.before)} to ${usd2(price)} per use`);
      return { id, name: saved.name, price, before: saved.before, changed: true };
    }],

    // ---- budgets: admins see and set any department; a head sees and sets their own; a worker only sees their own ----
    ["GET", /^\/api\/budgets$/, "budget_view", async ({ user }) => {
      const departments = await budgetDepartments(user);
      const wanted = new Set(departments.map(keyOf));
      const report = await fullReport(user);
      // Money spent per department per month, from the same numbers as the Finances page.
      const spending = [];
      const undated = [];
      for (const d of report.departmentDetails.filter((x) => wanted.has(keyOf(x.name)))) {
        const months = new Map();
        for (const day of d.byDate) {
          const m = months.get(day.name.slice(0, 7)) || { department: d.name, period: day.name.slice(0, 7), spent: 0, uses: 0, lastDate: day.name };
          m.spent += day.spent;
          m.uses += day.uses;
          if (day.name > m.lastDate) m.lastDate = day.name;
          months.set(m.period, m);
        }
        const dated = [...months.values()].map((m) => ({ ...m, spent: Math.round(m.spent * 100) / 100 }));
        spending.push(...dated);
        const rest = Math.round((d.spent - dated.reduce((s, m) => s + m.spent, 0)) * 100) / 100;
        if (rest > 0) undated.push({ department: d.name, spent: rest });
      }
      const budgets = (await repo.listBudgets(departments)).map((b) => ({
        department: b.department, periodType: b.period_type || periodType(b.period) || "month", period: b.period,
        amount: Number(b.amount), setBy: b.set_by || null, updatedAt: toIso(b.updated_at),
      }));
      const today = localDate(cfg.now ? cfg.now() : new Date());
      // The current month, quarter and academic year for each department: budget, spent, remaining, over?
      const overview = departments.flatMap((department) => BUDGET_TYPES.map((type) => {
        const row = budgetRows({ today, budgets, spending }, department, type).find((x) => x.status === "current");
        return { department, periodType: type, period: row.period, label: row.label, budget: row.budget, spent: row.spent,
          remaining: row.remaining, used: row.used === Infinity ? null : row.used, over: row.over, level: row.level };
      }));
      return {
        departments,
        canEdit: can(user, "budget"),
        budgets,
        spending,
        undatedSpending: undated,
        overview,
        today,
        sampleData: SAMPLE_DATA,
      };
    }],

    ["PUT", /^\/api\/budgets\/([^/]+)\/([^/]+)$/, "budget", async ({ params, body, user }) => {
      const [deptParam, period] = params;
      const type = periodType(period);
      if (!BUDGET_TYPES.includes(type)) {
        throw bad("The period must be a month (2026-11), an academic-year quarter (AY2026-27-Q2 = Oct-Dec 2026) or an academic year (AY2026-27).");
      }
      const department = (await listDepartmentNames()).find((n) => keyOf(n) === keyOf(deptParam));
      if (!department) throw new HttpError(404, "No such department.");
      const own = await budgetDepartments(user, true);
      if (!own.some((n) => keyOf(n) === keyOf(department))) throw new HttpError(403, "You can only set the budget for your own department.");
      const amount = readAmount(body.amount);
      const before = (await repo.listBudgets([department])).find((b) => b.period === period && (b.period_type || "month") === type);
      await repo.upsertBudget({ department, periodType: type, period, amount, userId: user.id });
      const what = type === "month" ? period : `${period} (${periodLabel(period)})`;
      await audit(user, "budget.set", `set the ${department} budget for ${what} to ${usd2(amount)} (was ${before ? usd2(before.amount) : "not set"})`);
      return { department, periodType: type, period, amount };
    }],

    // ---------- collaboration: messages between people who may collaborate ----------
    // Channels are "General" plus one per active department. Admins and heads can read and post in every
    // channel; a department worker only in General and their own department's. A direct message is readable only by its two people. No message text goes in the
    // activity log.
    ["GET", /^\/api\/collab\/channels$/, "collaborate", async ({ user }) => ({ channels: await collabChannels(user) })],

    ["GET", /^\/api\/collab\/people$/, "collaborate", async ({ user }) => ({
      people: (await repo.listUsers())
        .map(withRole)
        .filter((u) => can(u, "collaborate") && !isPending(u) && keyOf(u.name) !== keyOf(user.name))
        .map((u) => ({ name: u.name, fullName: u.fullName || null, role: u.role, department: u.department || null })),
    })],

    ["GET", /^\/api\/collab\/messages$/, "collaborate", async ({ url, user }) => {
      const afterId = Math.max(0, Math.floor(Number(url.searchParams.get("after")) || 0));
      const channel = url.searchParams.get("channel");
      const withName = url.searchParams.get("with");
      let rows;
      if (channel) {
        if (!(await collabChannels(user)).includes(channel)) throw new HttpError(404, "Channel not found.");
        rows = await repo.listChannelMessages({ channel, afterId, limit: 100 });
      } else if (withName) {
        const other = withRole(await repo.findUserByKey(keyOf(withName)));
        if (!other || !can(other, "collaborate") || other.id === user.id) throw new HttpError(404, "Person not found.");
        rows = await repo.listDirectMessages({ userA: user.id, userB: other.id, afterId, limit: 100 });
      } else {
        throw bad("Pick a channel or a person.");
      }
      return { messages: rows.map((r) => messageOut(r, user)) };
    }],

    ["POST", /^\/api\/collab\/messages$/, "collaborate", async ({ body, user }) => {
      const text = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n").trim() : "";
      if (!text) throw bad("Type a message first.");
      if (text.length > 2000) throw bad("Messages can be up to 2000 characters.");
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw bad("That message has characters that aren't allowed.");
      const hasChannel = typeof body.channel === "string" && body.channel !== "";
      const hasTo = typeof body.to === "string" && body.to !== "";
      if (hasChannel === hasTo) throw bad("Pick a channel or a person to message.");
      let channel = null;
      let recipientId = null;
      if (hasChannel) {
        if (!(await collabChannels(user)).includes(body.channel)) throw new HttpError(404, "Channel not found.");
        channel = body.channel;
      } else {
        const other = withRole(await repo.findUserByKey(keyOf(body.to)));
        if (!other || !can(other, "collaborate")) throw new HttpError(404, "Person not found.");
        if (other.id === user.id) throw bad("You can't message yourself.");
        recipientId = other.id;
      }
      const id = await repo.addMessage({ senderId: user.id, channel, recipientId, body: text });
      return [201, { message: { id, from: { name: user.name, fullName: user.fullName || null }, body: text, at: new Date().toISOString(), mine: true } }];
    }],

    ["GET", /^\/api\/dashboard$/, "view", async ({ user }) => {
      const docs = (await repo.listDocuments(workerScope(user))).map((d) => ({ ...summary(d, user), tableCount: Number(d.table_count), rowCount: Number(d.row_count) }));
      const byType = {};
      for (const d of docs) byType[d.type] = (byType[d.type] || 0) + 1;

      return {
        summary: {
          documents: docs.length,
          tables: docs.reduce((n, d) => n + d.tableCount, 0),
          rows: docs.reduce((n, d) => n + d.rowCount, 0),
          lastUploadAt: docs[0]?.uploadedAt || null,
          byType,
        },
        recent: docs.slice(0, 5),
      };
    }],
  ];

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) throw new HttpError(404, "Not found.");
      const [, re, need, run] = route;

      if (req.method !== "GET" && !/^application\/json/i.test(req.headers["content-type"] || "")) {
        throw new HttpError(415, "Requests must be JSON.");
      }
      const user = await sessionUser(req);
      if (need) {
        if (!user) throw new HttpError(401, "Please log in.");
        if (!can(user, need)) throw new HttpError(403, "Your role can't do that.");
      }
      const body = ["POST", "PUT", "PATCH"].includes(req.method) ? await readJson(req, cfg.maxBodyBytes) : {};
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("Expected a JSON object.");

      let params;
      try {
        params = re.exec(url.pathname).slice(1).map((p) => decodeURIComponent(p));
      } catch {
        throw bad("Bad address.");
      }
      const out = await run({ req, res, url, params, body, user });
      Array.isArray(out) ? send(res, out[0], out[1]) : send(res, 200, out);
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message, ...(err.extra || {}) });
      console.error(err);
      send(res, 500, { error: "Something went wrong on the server." });
    }
  };
}
