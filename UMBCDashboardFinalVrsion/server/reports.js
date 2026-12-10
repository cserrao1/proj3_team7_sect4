// Builds the numbers for the Reports page: how often each resource was used, by whom, and when.
// It looks at every uploaded table that has a "Resource" column and, when the same table also has
// Department, Date, Student Name and Student Code columns, uses those too. Pure functions: the
// database reads are passed in, so this file has no SQL.

import { addDays, daysBetween, periodLabel, periodOf, periodRange, previousPeriod } from "./periods.js";

const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const HEADERS = {
  resource: ["resource", "resources", "resourcename", "resourceused", "resourcetype"],
  department: ["department", "dept", "office"],
  date: ["date", "dateused", "usagedate", "visitdate", "dateofuse"],
  name: ["studentname", "studentfullname", "fullname", "name", "student"],
  code: ["studentcode", "code", "studentid", "idcode", "uniquecode", "uniqueid"],
};

function findColumn(columns, wanted, skip) {
  for (const w of wanted) {
    const hit = columns.find((c) => !skip.includes(c.col_index) && squash(c.name) === w);
    if (hit) return hit.col_index;
  }
  return -1;
}

// Index of a table's Department column (same header names the reports use), or -1 if it has none.
// names: the column names, in order.
export const departmentColumn = (names) => findColumn(names.map((name, i) => ({ col_index: i, name })), HEADERS.department, []);

// columnRows: [{ table_id, col_index, name }] -> one plan per table that has a Resource column.
export function planTables(columnRows) {
  const byTable = new Map();
  for (const c of columnRows) {
    if (!byTable.has(c.table_id)) byTable.set(c.table_id, []);
    byTable.get(c.table_id).push(c);
  }
  const plans = [];
  for (const [tableId, cols] of byTable) {
    const resource = findColumn(cols, HEADERS.resource, []);
    if (resource < 0) continue;
    const used = [resource];
    const pick = (key) => {
      const i = findColumn(cols, HEADERS[key], used);
      if (i >= 0) used.push(i);
      return i;
    };
    const plan = { tableId, resource, department: pick("department"), date: pick("date"), name: pick("name"), code: pick("code") };
    plans.push(plan);
  }
  return plans;
}

const tidy = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const keyOf = (s) => tidy(s).toLowerCase();

const OTHER = "Other (not on the list)";

// The current name for a value that may be an old (renamed) name: aliases = { "<old key>": "Current name" }.
export const canonicalName = (aliases, value) => {
  const v = tidy(value);
  return (aliases && aliases[keyOf(v)]) || v;
};

// The list entry for a name (matched ignoring capitalization and extra spaces). Names that aren't on
// the list all go into one "Other" entry, so a typo shows up in Reports instead of vanishing.
function slot(map, label, unlisted) {
  const key = keyOf(label);
  if (map.has(key)) return map.get(key);
  unlisted.add(label);
  if (!map.has("\u0000other")) map.set("\u0000other", { name: OTHER, uses: 0, students: new Map(), byRes: new Map(), days: new Map(), other: true });
  return map.get("\u0000other");
}

const fresh = (names) => new Map(names.map((n) => [keyOf(n), { name: tidy(n), uses: 0, students: new Map(), byRes: new Map(), days: new Map() }]));

// Warnings for an upload: Resource / Department values that aren't on the lists.
// table: { columns: [{ name }], rows: [[{ text }]] } (the shape format.js produces)
export function unlistedWarnings(table, catalog) {
  const cols = table.columns.map((c, i) => ({ col_index: i, name: c.name }));
  const checks = [
    ["Resource", findColumn(cols, HEADERS.resource, []), catalog.resources],
    ["Department", findColumn(cols, HEADERS.department, []), catalog.departments],
  ];
  const out = [];
  for (const [label, index, names] of checks) {
    if (index < 0) continue;
    const known = new Set([...names.map(keyOf), ...Object.keys(catalog.aliases?.[label.toLowerCase()] || {})]);
    const bad = new Set();
    for (const row of table.rows) {
      const v = tidy(row[index]?.text);
      if (v && !known.has(keyOf(v))) bad.add(v);
    }
    if (bad.size) {
      const shown = [...bad].slice(0, 5).map((v) => `"${v}"`).join(", ");
      out.push(`${table.title}: the ${label} column has names that aren't on the ${label.toLowerCase()} list: ${shown}${bad.size > 5 ? "…" : ""}. Reports counts them as "${OTHER}".`);
    }
  }
  return out;
}

// This period so far against the previous period over the same number of days (a fair like-for-like), plus
// the previous period in full for context. type: week (Monday start) | month | quarter (academic: Q1 = Jul-Sep).
// rows: [{ date: 'YYYY-MM-DD', resource, department, student (a key or null), cost }] - dated uses only, already
// limited to what the person may see. today: 'YYYY-MM-DD'.
// Each number has { current, previous, change, pct }: pct is null when the previous value is 0.
export function comparePeriods(rows, type, today) {
  const current = periodOf(type, today);
  const cur = periodRange(current);
  const days = daysBetween(cur.from, today) + 1;
  const prevCode = previousPeriod(current);
  const prev = periodRange(prevCode);
  const prevTo = [addDays(prev.from, days - 1), prev.to].sort()[0]; // a shorter previous month stops at its end
  const windows = { current: [cur.from, today], previous: [prev.from, prevTo], previousFull: [prev.from, prev.to] };
  const blank = () => ({ uses: 0, spent: 0, students: new Set() });
  const totals = { current: blank(), previous: blank(), previousFull: blank() };
  const by = { department: new Map(), resource: new Map() };
  for (const r of rows) {
    for (const [w, [from, to]] of Object.entries(windows)) {
      if (r.date < from || r.date > to) continue;
      const t = totals[w];
      t.uses += 1;
      t.spent += r.cost;
      if (r.student) t.students.add(r.student);
      if (w === "previousFull") continue;
      for (const [kind, name] of [["department", r.department], ["resource", r.resource]]) {
        if (!by[kind].has(name)) by[kind].set(name, { current: blank(), previous: blank() });
        const e = by[kind].get(name)[w];
        e.uses += 1;
        e.spent += r.cost;
        if (r.student) e.students.add(r.student);
      }
    }
  }
  const money = (n) => Math.round(n * 100) / 100;
  const flat = (t) => ({ uses: t.uses, spent: money(t.spent), students: t.students.size });
  const delta = (a, b) => ({ current: a, previous: b, change: money(a - b), pct: b ? Math.round(((a - b) / b) * 1000) / 1000 : null });
  const diff = (a, b) => ({ uses: delta(a.uses, b.uses), spent: delta(a.spent, b.spent), students: delta(a.students, b.students) });
  const list = (map) => [...map.entries()]
    .map(([name, e]) => ({ name, ...diff(flat(e.current), flat(e.previous)) }))
    .sort((a, b) => b.uses.current - a.uses.current || b.uses.previous - a.uses.previous || a.name.localeCompare(b.name));
  return {
    type,
    current: { period: current, label: periodLabel(current), from: cur.from, to: today, days, totalDays: daysBetween(cur.from, cur.to) + 1 },
    previous: { period: prevCode, label: periodLabel(prevCode), from: prev.from, to: prevTo, fullTo: prev.to, days: daysBetween(prev.from, prevTo) + 1 },
    totals: diff(flat(totals.current), flat(totals.previous)),
    previousFull: flat(totals.previousFull),
    byDepartment: list(by.department),
    byResource: list(by.resource),
  };
}

// catalog: { resources: [names], departments: [names], values: { "<resource key>": cost },
//            aliases: { resource: { "<old name key>": "Current name" }, department: { ... } },
//            inactive: { resources: [names], departments: [names] } }
//   Every name, active or not, is listed. An old (renamed) name in the data counts as the current one.
//   A deactivated department or resource with no uses in this report is left out of its lists.
// fetchCells(tableId, [colIndex...]) -> [{ row_index, col_index, value_text, value_date }]
// options (for the reach / repeat-use measures in `reach`):
//   populations: { "<department name>": number | null } (server/catalog.js POPULATIONS)
//   scopeDepartment: a department name to limit `reach` to (a department worker's own), or null for all
//   tableDepartments: Map(tableId -> the department its document was uploaded to), used with scopeDepartment
//   limitToScope: true = EVERY number is limited to scopeDepartment (a department worker's report), not just `reach`
//   filter: { from, to, department, resource } (from/to are YYYY-MM-DD, inclusive). Rows outside it are
//     left out of every number. With a date filter, rows without a date are left out too.
//   today: 'YYYY-MM-DD' for `comparison` (this week / month / quarter so far against the last one). The
//     comparison follows the scope and the department / resource filters, but not the date filter.
export async function buildReport(columnRows, fetchCells, catalog = { resources: [], departments: [] }, gpas = {}, options = {}) {
  const { populations = {}, scopeDepartment = null, tableDepartments = null, limitToScope = false, filter = {} } = options;
  const today = options.today || new Date().toISOString().slice(0, 10);
  const compareRows = []; // dated uses for `comparison` (before the date filter)
  const aliasOf = { resource: catalog.aliases?.resource || {}, department: catalog.aliases?.department || {} };
  const scopeKey = scopeDepartment == null ? null : keyOf(canonicalName(aliasOf.department, scopeDepartment));
  const want = {
    from: filter.from || null,
    to: filter.to || null,
    department: filter.department ? keyOf(canonicalName(aliasOf.department, filter.department)) : null,
    resource: filter.resource ? keyOf(canonicalName(aliasOf.resource, filter.resource)) : null,
  };
  const dateOf = (row) => row.date?.value_date || (/^\d{4}-\d{2}-\d{2}/.test(row.date?.value_text || "") ? row.date.value_text.slice(0, 10) : "");
  // The resource x department x month table (what Export CSV downloads).
  const crossTab = new Map();
  // Reach / repeat-use counters, only for rows in scope. Students are keyed like everywhere else here.
  const R = { uses: 0, students: new Map(), months: new Map(), res: new Map(), dept: new Map(), from: null, to: null, undated: 0 };
  const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);
  const bucket = (map, key) => {
    if (!map.has(key)) map.set(key, { uses: 0, students: new Map(), months: new Map(), res: new Map() });
    return map.get(key);
  };
  const resources = fresh(catalog.resources);
  const departments = fresh(catalog.departments);
  const months = new Map();
  const days = new Map();
  const everyone = new Set();
  const tables = new Set();
  const unlisted = { resources: new Set(), departments: new Set() };
  let uses = 0;
  let noDepartment = 0;
  let unpricedUses = 0;
  let totalSpent = 0;
  const price = (name) => catalog.values?.[keyOf(name)] ?? 0; // unlisted resources are worth 0

  for (const plan of planTables(columnRows)) {
    const fields = { resource: plan.resource, department: plan.department, date: plan.date, name: plan.name, code: plan.code };
    const wanted = Object.values(fields).filter((i) => i >= 0);
    const byIndex = new Map(Object.entries(fields).filter(([, i]) => i >= 0).map(([f, i]) => [i, f]));
    // A scoped (department worker) report only counts tables from documents uploaded to that department.
    const tableInScope = scopeKey == null || !tableDepartments || keyOf(canonicalName(aliasOf.department, tableDepartments.get(plan.tableId))) === scopeKey;
    if (limitToScope && !tableInScope) continue; // a worker's report skips other departments' documents

    const rows = new Map();
    for (const cell of await fetchCells(plan.tableId, wanted)) {
      if (!rows.has(cell.row_index)) rows.set(cell.row_index, {});
      rows.get(cell.row_index)[byIndex.get(cell.col_index)] = cell;
    }

    for (const row of rows.values()) {
      const resource = canonicalName(aliasOf.resource, row.resource?.value_text);
      if (!resource) continue;
      // A worker's scope and the filters: rows outside them are left out of every number below.
      // A blank Department cell (or no Department column) means the department the file was uploaded to.
      const dept = canonicalName(aliasOf.department, tidy(row.department?.value_text) || tidy(tableDepartments?.get(plan.tableId)));
      const rowDept = keyOf(dept);
      if (limitToScope && scopeKey != null && rowDept !== scopeKey) continue;
      if (want.department && rowDept !== want.department) continue;
      if (want.resource && keyOf(resource) !== want.resource) continue;
      {
        const day = dateOf(row);
        if (day) {
          const listedRes = resources.has(keyOf(resource));
          const listedDept = dept && departments.has(keyOf(dept));
          const nm = tidy(row.name?.value_text);
          compareRows.push({
            date: day,
            resource: listedRes ? resources.get(keyOf(resource)).name : OTHER,
            department: !dept ? "(no department)" : listedDept ? departments.get(keyOf(dept)).name : OTHER,
            student: nm ? `${keyOf(nm)}|${tidy(row.code?.value_text)}` : null,
            cost: listedRes ? price(resource) : 0,
          });
        }
      }
      if (want.from || want.to) {
        const day = dateOf(row);
        if (!day || (want.from && day < want.from) || (want.to && day > want.to)) continue;
      }
      uses += 1;
      tables.add(plan.tableId);

      const r = slot(resources, resource, unlisted.resources);
      r.uses += 1;
      const cost = r.other ? 0 : price(r.name);
      if (r.other) unpricedUses += 1;
      totalSpent += cost;

      let d = null; // this row's department entry, if it has one
      if (dept) {
        d = slot(departments, dept, unlisted.departments);
        d.uses += 1;
        d.byRes.set(r.name, (d.byRes.get(r.name) || 0) + 1); // which resources this department used
      } else {
        noDepartment += 1;
      }

      const dateText = row.date?.value_date || (/^\d{4}-\d{2}-\d{2}/.test(row.date?.value_text || "") ? row.date.value_text.slice(0, 10) : "");
      if (dateText) {
        const day = days.get(dateText) || { name: dateText, uses: 0, spent: 0 };
        day.uses += 1;
        day.spent += cost;
        days.set(dateText, day);
        if (d) {
          const dd = d.days.get(dateText) || { name: dateText, uses: 0, spent: 0 };
          dd.uses += 1;
          dd.spent += cost;
          d.days.set(dateText, dd);
        }
        const m = months.get(dateText.slice(0, 7)) || { name: dateText.slice(0, 7), uses: 0, spent: 0 };
        m.uses += 1;
        m.spent += cost;
        months.set(m.name, m);
      }

      const name = tidy(row.name?.value_text);
      if (name) {
        const code = tidy(row.code?.value_text);
        const sk = `${keyOf(name)}|${code}`;
        everyone.add(sk);
        const s = r.students.get(sk) || { name, code, uses: 0 };
        s.uses += 1;
        r.students.set(sk, s);
        if (d) {
          const ds = d.students.get(sk) || { name, code, uses: 0, spent: 0 };
          ds.uses += 1;
          ds.spent += cost;
          d.students.set(sk, ds);
        }
      }

      {
        const k = [r.name, d ? d.name : "(no department)", dateText ? dateText.slice(0, 7) : "(no date)"];
        const key = k.join("\u0000");
        const e = crossTab.get(key) || { resource: k[0], department: k[1], month: k[2], uses: 0 };
        e.uses += 1;
        crossTab.set(key, e);
      }

      // Reach / repeat use (rows in scope only: a worker's own department, in their department's documents).
      if (tableInScope && (scopeKey == null || (d && !d.other && keyOf(d.name) === scopeKey))) {
        const month = dateText ? dateText.slice(0, 7) : "";
        const sk = name ? `${keyOf(name)}|${tidy(row.code?.value_text)}` : null;
        R.uses += 1;
        if (dateText) {
          if (!R.from || dateText < R.from) R.from = dateText;
          if (!R.to || dateText > R.to) R.to = dateText;
        } else {
          R.undated += 1;
        }
        const targets = [R, bucket(R.res, r.name)];
        if (d) {
          const rd = bucket(R.dept, d.name);
          targets.push(rd, bucket(rd.res, r.name));
        }
        for (const t of targets) {
          if (t !== R) t.uses += 1;
          if (!sk) continue;
          bump(t.students, sk);
          if (month) {
            if (!t.months.has(month)) t.months.set(month, new Set());
            t.months.get(month).add(sk);
          }
        }
      }
    }
  }

  // A deactivated department or resource that nobody used (in this report's scope and filters) is left out.
  const inactive = { resources: new Set((catalog.inactive?.resources || []).map(keyOf)), departments: new Set((catalog.inactive?.departments || []).map(keyOf)) };
  for (const n of catalog.resources) if (inactive.resources.has(keyOf(n)) && !resources.get(keyOf(n))?.uses) resources.delete(keyOf(n));
  for (const n of catalog.departments) if (inactive.departments.has(keyOf(n)) && !departments.get(keyOf(n))?.uses) departments.delete(keyOf(n));
  const listedResources = catalog.resources.filter((n) => resources.has(keyOf(n)));

  // Most used first; names nobody used stay in the list (in catalog order), and "Other" goes last.
  const order = (map) => {
    const all = [...map.values()];
    const listed = all.filter((e) => !e.other).map((e, i) => ({ e, i }));
    listed.sort((a, b) => b.e.uses - a.e.uses || a.i - b.i);
    return [...listed.map((x) => x.e), ...all.filter((e) => e.other && e.uses > 0)];
  };
  const byUses = (a, b) => b.uses - a.uses || a.name.localeCompare(b.name);
  const byResource = order(resources).map((r) => ({ name: r.name, uses: r.uses, students: [...r.students.values()].sort(byUses) }));
  // For each department (list order, "Other" last): how many times each resource was used there.
  const resourceNames = [...listedResources.map(tidy), ...(resources.get("\u0000other")?.uses ? [OTHER] : [])];
  const departmentResources = [...departments.values()]
    .filter((d) => !d.other || d.uses > 0)
    .map((d) => ({
      name: d.name,
      uses: d.uses,
      resources: resourceNames.map((n) => ({ name: n, uses: d.byRes.get(n) || 0 })),
    }));
  // Student success: average GPA of the distinct students behind each department / resource.
  // gpas: { "<lower-cased name>|<code>": gpa }. Each student counts once per department or resource.
  const gpaAvg = (keys) => {
    const g = [...keys].map((k) => gpas[k]).filter((x) => typeof x === "number");
    return { students: g.length, average: g.length ? Math.round((g.reduce((a, b) => a + b, 0) / g.length) * 100) / 100 : null };
  };
  const success = {
    overall: gpaAvg(Object.keys(gpas)),
    participants: gpaAvg(everyone),
    byDepartment: [...departments.values()].filter((d) => !d.other).map((d) => ({ name: d.name, ...gpaAvg(d.students.keys()) })),
    byResource: [...resources.values()].filter((r) => !r.other).map((r) => ({ name: r.name, ...gpaAvg(r.students.keys()) })),
  };

  // Money: every use is charged the resource's value (see server/catalog.js).
  const money = (n) => Math.round(n * 100) / 100;
  const finance = {
    totalSpent: money(totalSpent),
    unpricedUses,
    prices: listedResources.map((n) => ({ name: tidy(n), value: price(n) })),
    byDepartment: departmentResources.map((d) => ({
      name: d.name,
      uses: d.uses,
      spent: money(d.resources.reduce((sum, r) => sum + r.uses * price(r.name), 0)),
      resources: d.resources.map((r) => ({ name: r.name, uses: r.uses, value: price(r.name), spent: money(r.uses * price(r.name)) })),
    })),
    byResource: byResource
      .map((r) => ({ name: r.name, uses: r.uses, value: price(r.name), spent: money(r.uses * price(r.name)) }))
      .sort((a, b) => b.spent - a.spent || b.uses - a.uses),
    byDate: [...days.values()].sort((a, b) => a.name.localeCompare(b.name)).map((d) => ({ name: d.name, spent: money(d.spent) })),
    byMonth: [...months.values()].sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ name: m.name, spent: money(m.spent) })),
  };
  // Everything one department's own page needs.
  const departmentDetails = [...departments.values()]
    .filter((d) => !d.other || d.uses > 0)
    .map((d) => {
      const resourcesUsed = resourceNames.map((n) => {
        const n2 = d.byRes.get(n) || 0;
        return { name: n, uses: n2, value: price(n), spent: money(n2 * price(n)) };
      });
      return {
        name: d.name,
        uses: d.uses,
        spent: money(resourcesUsed.reduce((sum, r) => sum + r.spent, 0)),
        resources: resourcesUsed,
        byDate: [...d.days.values()].sort((a, b) => a.name.localeCompare(b.name)).map((x) => ({ name: x.name, uses: x.uses, spent: money(x.spent) })),
        students: [...d.students.values()].sort((a, b) => b.spent - a.spent || b.uses - a.uses || a.name.localeCompare(b.name)).map((x) => ({ ...x, spent: money(x.spent) })),
      };
    });
  // Reach and repeat use. repeatShare = students with 2+ uses / distinct students (null with no students);
  // reach = distinct students / the department's population from server/catalog.js (null until one is set).
  const repeat = (students) => {
    const n = students.size;
    const repeatStudents = [...students.values()].filter((u) => u >= 2).length;
    return { students: n, repeatStudents, repeatShare: n ? repeatStudents / n : null };
  };
  const perMonth = (months) => [...months].sort(([a], [b]) => a.localeCompare(b)).map(([name, set]) => ({ name, students: set.size }));
  const empty = { uses: 0, students: new Map(), months: new Map(), res: new Map() };
  const popOf = (name) => {
    const hit = Object.entries(populations).find(([k]) => keyOf(canonicalName(aliasOf.department, k)) === keyOf(name));
    const n = Number(hit?.[1]);
    return hit && hit[1] != null && Number.isFinite(n) && n > 0 ? n : null;
  };
  const reach = {
    scope: scopeDepartment,
    window: { label: "All uploaded data", from: R.from, to: R.to, undatedUses: R.undated },
    overall: { uses: R.uses, ...repeat(R.students) },
    byMonth: perMonth(R.months),
    byResource: resourceNames.map((n) => {
      const x = R.res.get(n) || empty;
      return { name: n, uses: x.uses, ...repeat(x.students) };
    }).filter((x) => x.name !== OTHER || x.uses > 0),
    byDepartment: [...departments.values()]
      .filter((d) => (!d.other || R.dept.has(d.name)) && (scopeKey == null || keyOf(d.name) === scopeKey))
      .map((d) => {
        const x = R.dept.get(d.name) || empty;
        const counts = repeat(x.students);
        const population = d.other ? null : popOf(d.name);
        return {
          name: d.name,
          other: !!d.other,
          uses: x.uses,
          ...counts,
          population,
          reach: population ? counts.students / population : null,
          byMonth: perMonth(x.months),
          byResource: resourceNames.map((n) => {
            const y = x.res.get(n) || empty;
            return { name: n, uses: y.uses, ...repeat(y.students) };
          }).filter((y) => y.uses > 0),
        };
      }),
  };

  return {
    filters: { from: want.from, to: want.to, department: filter.department || null, resource: filter.resource || null, scope: limitToScope ? scopeDepartment : null },
    comparison: Object.fromEntries(["week", "month", "quarter"].map((t) => [t, comparePeriods(compareRows, t, today)])),
    table: [...crossTab.values()].sort((a, b) => a.month.localeCompare(b.month) || a.department.localeCompare(b.department) || a.resource.localeCompare(b.resource)),
    reach,
    success,
    departmentDetails,
    finance,
    totals: {
      uses,
      resourcesUsed: byResource.filter((r) => r.uses > 0 && r.name !== OTHER).length,
      resourcesListed: listedResources.length,
      students: everyone.size,
      documents: tables.size,
    },
    byResource,
    byDepartment: order(departments).map((d) => ({ name: d.name, uses: d.uses })),
    departmentResources,
    noDepartment,
    byDate: [...days.values()].sort((a, b) => a.name.localeCompare(b.name)),
    byMonth: [...months.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unlisted: { resources: [...unlisted.resources], departments: [...unlisted.departments] },
  };
}
