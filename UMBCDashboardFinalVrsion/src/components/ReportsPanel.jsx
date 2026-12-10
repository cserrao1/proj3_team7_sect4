import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../AuthContext";
import Chart from "./Chart";
import PeriodCompare from "./PeriodCompare";
import { DepartmentReachTable, ResourceRepeatTable, RepeatValue, ScopeNote, StudentsByMonthChart, WindowNote, pct } from "./ReachMeasures";

const monthLabel = (m) => {
  const [y, mo] = m.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(mo) - 1] || mo} ${y}`;
};

// One series of numbers keyed by name, in the shape the chart engine expects.
const series = (items, label, pick = (i) => i.uses) => ({
  labels: items.map((i) => i.name),
  series: [{ name: label, unit: null, values: items.map(pick) }],
});

const NO_FILTER = { from: "", to: "", department: "", resource: "" };
const OTHER = "Other (not on the list)";

// The filtered resource x department x month table as CSV (no student names: the table has none), with each
// resource's current cost per use (set by an admin on the Catalog page) and what those uses cost.
function downloadCsv(rows, filters, prices = []) {
  const cell = (v) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const value = new Map(prices.map((p) => [p.name.toLowerCase(), Number(p.value) || 0]));
  const cost = (r) => value.get(String(r.resource).toLowerCase()) ?? 0; // "Other (not on the list)" costs $0
  const lines = [["Resource", "Department", "Month", "Uses", "Cost per use (USD)", "Spent (USD)"],
    ...rows.map((r) => [r.resource, r.department, r.month, r.uses, cost(r).toFixed(2), (Math.round(r.uses * cost(r) * 100) / 100).toFixed(2)])];
  const csv = lines.map((l) => l.map(cell).join(",")).join("\n") + "\n";
  const parts = [filters.from && `from-${filters.from}`, filters.to && `to-${filters.to}`, filters.department, filters.resource]
    .filter(Boolean)
    .map((p) => String(p).toLowerCase().replace(/[^a-z0-9-]+/g, "-"));
  const name = `resource-usage${parts.length ? `-${parts.join("-")}` : ""}.csv`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function ReportsPanel() {
  const { role, profile, seesStudents } = useAuth();
  const isWorker = role === "department_worker";
  const [report, setReport] = useState(null); // null = loading
  const [error, setError] = useState("");
  const [departments, setDepartments] = useState([]);
  const [draft, setDraft] = useState(NO_FILTER); // what's typed in the filter bar
  const [applied, setApplied] = useState(NO_FILTER); // what the numbers below use

  const load = useCallback(() => {
    setError("");
    const params = new URLSearchParams(Object.entries(applied).filter(([, v]) => v));
    api
      .get(`/api/reports/resources${params.size ? `?${params}` : ""}`)
      .then(setReport)
      .catch((e) => {
        setError(e.message);
        setReport({ totals: { uses: 0 }, byResource: [], byDepartment: [], byMonth: [], unlisted: null, table: [] });
      });
  }, [applied]);
  useEffect(load, [load]);
  useEffect(() => {
    api.get("/api/catalog").then((r) => setDepartments(r.departments || [])).catch(() => setDepartments([]));
  }, []);

  if (!report) return <div className="card"><p className="users__note">Loading…</p></div>;

  const { totals, byResource, byDepartment, byMonth, unlisted, reach } = report;
  const empty = totals.uses === 0;
  const used = byResource.filter((r) => r.uses > 0);
  const stray = [...(unlisted?.resources || []), ...(unlisted?.departments || [])];
  const filtering = Object.values(applied).some(Boolean);
  const resourceNames = byResource.map((r) => r.name).filter((n) => n !== OTHER);
  // A worker's report is always their own department (the server enforces it too).
  // Active departments, plus deactivated ones that still have data in the report.
  const deptChoices = isWorker
    ? departments.filter((d) => d === profile?.department)
    : [...new Set([...departments, ...byDepartment.map((d) => d.name).filter((n) => n !== OTHER), ...(applied.department ? [applied.department] : [])])];

  function apply(e) {
    e.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) return setError("The start date is after the end date.");
    setReport(null);
    setApplied({ ...draft });
  }
  function clear() {
    setDraft(NO_FILTER);
    if (filtering) {
      setReport(null);
      setApplied(NO_FILTER);
    }
  }

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Resource usage</h2>
          <div className="reports__actions">
            <button className="btn-ghost" onClick={() => downloadCsv(report.table || [], applied, report.finance?.prices)} disabled={!report.table?.length}>Export CSV</button>
            <button className="btn-ghost" onClick={load}>Refresh</button>
          </div>
        </div>
        <form className="reports__filters" onSubmit={apply} aria-label="Report filters">
          <label>From <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
          <label>To <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
          <label>
            Department{" "}
            <select value={draft.department} onChange={(e) => setDraft({ ...draft, department: e.target.value })}>
              <option value="">{isWorker ? profile?.department || "Your department" : "All departments"}</option>
              {!isWorker && deptChoices.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label>
            Resource{" "}
            <select value={draft.resource} onChange={(e) => setDraft({ ...draft, resource: e.target.value })}>
              <option value="">All resources</option>
              {resourceNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button className="btn-accent" type="submit">Apply</button>
          <button className="btn-ghost" type="button" onClick={clear} disabled={!filtering && !Object.values(draft).some(Boolean)}>Clear</button>
        </form>
        {(filtering || isWorker) && (
          <p className="users__note reports__scope">
            {isWorker ? `Showing ${profile?.department || "your department"} only. ` : ""}
            {filtering
              ? `Filtered: ${[
                  applied.from || applied.to ? `${applied.from || "the start"} to ${applied.to || "today"}` : null,
                  applied.department,
                  applied.resource,
                ].filter(Boolean).join(" · ")}. With a date filter, rows without a date are left out.`
              : ""}
          </p>
        )}
        {error && <p className="docs__warn">{error}</p>}
        {empty && filtering ? (
          <p className="users__note">No uses match these filters.</p>
        ) : empty ? (
          <p className="users__note">
            No resource data yet. Upload a file on the Documents page that has a "Resource" column (for example
            Student Name, Student Code, Resource, Department, Date) and the charts will appear here. The lists being tracked
            (managed by an admin on the Catalog page) are: {departments.join(", ") || "no departments yet"}; and {resourceNames.join(", ") || "no resources yet"}.
          </p>
        ) : (
          <div className="reports__stats">
            <div><strong>{totals.uses}</strong><span>times resources were used</span></div>
            <div><strong>{totals.resourcesUsed} of {totals.resourcesListed}</strong><span>resources used</span></div>
            <div><strong>{totals.students}</strong><span>students who used them</span></div>
            <div><strong>{totals.documents}</strong><span>documents counted</span></div>
          </div>
        )}
        {!empty && stray.length > 0 && (
          <p className="docs__warn">
            Some names in the uploaded files aren't on the department or resource lists ({stray.slice(0, 5).join(", ")}
            {stray.length > 5 ? "…" : ""}). They are counted under "Other (not on the list)".
          </p>
        )}
      </div>

      {!empty && (
        <>
          <PeriodCompare comparison={report.comparison} title={`This period vs last period${applied.department || applied.resource ? " (filtered)" : ""}`} />
          <div className="reports__grid">
            <div className="card">
              <h3>Times each resource was used</h3>
              <div className="chart"><Chart kind="hbar" data={series(byResource, "Uses")} title="Times each resource was used" width={440} height={Math.max(220, byResource.length * 36 + 60)} /></div>
            </div>
            <div className="card">
              <h3>Share of total use</h3>
              <div className="chart"><Chart kind="donut" data={series(byResource, "Uses")} title="Share of total use" width={440} height={260} /></div>
            </div>
          </div>

          {totals.students > 0 && (
            <div className="card">
              <h3>Different students per resource</h3>
              <div className="chart"><Chart kind="bar" data={series(byResource, "Students", (r) => r.students.length)} title="Different students per resource" width={680} height={280} /></div>
            </div>
          )}

          <div className="reports__grid">
            {byDepartment.length > 0 && (
              <div className="card">
                <h3>Use by department</h3>
                <div className="chart"><Chart kind="hbar" data={series(byDepartment, "Uses")} title="Use by department" width={440} height={Math.max(220, byDepartment.length * 40 + 60)} /></div>
              </div>
            )}
            {byMonth.length > 0 && (
              <div className="card">
                <h3>Use by month</h3>
                <div className="chart">
                  <Chart
                    kind={byMonth.length > 1 ? "line" : "bar"}
                    data={series(byMonth.map((m) => ({ ...m, name: monthLabel(m.name) })), "Uses")}
                    title="Use by month"
                    width={440}
                    height={260}
                  />
                </div>
              </div>
            )}
            {reach && byMonth.length > 0 && (
              <div className="card">
                <h3>Distinct students per month</h3>
                <div className="chart"><StudentsByMonthChart months={reach.byMonth} title="Distinct students per month" /></div>
                {reach.scope && <p className="users__note">{reach.scope} only.</p>}
              </div>
            )}
          </div>

          {reach && (
            <div className="card">
              <h3>Reach and repeat use</h3>
              <ScopeNote reach={reach} />
              <p className="users__note">
                Repeat-use share is the students with 2 or more uses divided by the distinct students. Reach is a department's
                distinct students divided by its population (set in server/catalog.js). Every rate covers <WindowNote win={reach.window} />.
              </p>
              <div className="reports__stats">
                <div><strong>{reach.overall.uses}</strong><span>uses</span></div>
                <div><strong>{reach.overall.students}</strong><span>distinct students</span></div>
                <div><strong>{reach.overall.repeatStudents}</strong><span>students with 2+ uses</span></div>
                <div>
                  <strong>{pct(reach.overall.repeatShare)}</strong>
                  <span>repeat-use share{reach.scope ? "" : " overall"}</span>
                  <WindowNote win={reach.window} />
                </div>
              </div>
              <h3>By department</h3>
              <DepartmentReachTable reach={reach} />
              <h3>Repeat use by resource</h3>
              <ResourceRepeatTable items={reach.byResource} win={reach.window} />
            </div>
          )}

          {totals.students > 0 && seesStudents && (
            <div className="card">
              <h3>Which students used each resource</h3>
              {used.map((r) => (
                <details key={r.name} className="docs__students">
                  <summary>{r.name} · {r.uses} use{r.uses === 1 ? "" : "s"} · {r.students.length} student{r.students.length === 1 ? "" : "s"}</summary>
                  <ul className="docs__students-list">
                    {r.students.map((s) => (
                      <li key={`${s.name}|${s.code}`}>
                        {s.name} {s.code && <span className="users__muted">({s.code})</span>}
                        {s.uses > 1 && <span className="users__muted"> · {s.uses} times</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
