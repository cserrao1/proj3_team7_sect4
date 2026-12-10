import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import Chart from "./Chart";

const gpa = (n) => (n == null ? "—" : n.toFixed(2));
const diff = (n, base) => {
  if (n == null || base == null) return "—";
  const d = Math.round((n - base) * 100) / 100;
  return `${d > 0 ? "+" : ""}${d.toFixed(2)}`;
};

// Highest average first; names with no students (no average) go last.
const ranked = (items) =>
  items
    .map((x, i) => ({ ...x, order: i }))
    .sort((a, b) => (b.average ?? -1) - (a.average ?? -1) || a.order - b.order);

const bars = (items) => ({
  labels: items.map((i) => i.name),
  series: [{ name: "Average GPA", unit: null, values: items.map((i) => i.average ?? 0) }],
});

function RankTable({ title, rows, overall }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Rank</th><th>Name</th><th>Students</th><th>Average GPA</th><th>Compared with all students</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.name}>
                <td>{r.average == null ? "—" : i + 1}</td>
                <td>{r.name}</td>
                <td>{r.students}</td>
                <td>{gpa(r.average)}</td>
                <td>{diff(r.average, overall)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Which department and which resource go with the highest average GPA.
export default function SuccessPanel() {
  const [report, setReport] = useState(null); // null = loading
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    api
      .get("/api/reports/resources")
      .then(setReport)
      .catch((e) => {
        setError(e.message);
        setReport({ success: null, totals: { uses: 0 } });
      });
  }, []);
  useEffect(load, [load]);

  const s = report?.success;
  const depts = useMemo(() => ranked(s?.byDepartment || []), [s]);
  const resources = useMemo(() => ranked(s?.byResource || []), [s]);

  if (!report) return <div className="card"><p className="users__note">Loading…</p></div>;

  const hasUsage = !!s && report.totals.uses > 0 && s.participants.students > 0;
  const overall = s?.overall.average ?? null;
  const topDept = depts[0]?.average != null ? depts[0] : null;
  const topRes = resources[0]?.average != null ? resources[0] : null;

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Student success</h2>
          <button className="btn-ghost" onClick={load}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        <p className="users__note">
          Each department's and resource's average GPA is taken over the different students who used it (a student counts once,
          however many times they used it). GPAs here are randomly generated sample values, so the differences between
          departments and resources are chance, not a real effect. "Highest average GPA" shows who the students with the best
          GPAs happened to be, and doesn't show that a resource caused better grades.
        </p>

        {!s || s.overall.students === 0 ? (
          <p className="users__note">No students yet. Upload a file on the Documents page and every new student gets a GPA.</p>
        ) : (
          <div className="reports__stats">
            <div><strong>{gpa(overall)}</strong><span>average GPA, all {s.overall.students} students</span></div>
            {hasUsage && <div><strong>{gpa(s.participants.average)}</strong><span>average GPA of the {s.participants.students} students who used a resource</span></div>}
            <div><strong>{topDept ? topDept.name : "—"}</strong><span>highest department average{topDept ? ` (${gpa(topDept.average)})` : ""}</span></div>
            <div><strong>{topRes ? topRes.name : "—"}</strong><span>highest resource average{topRes ? ` (${gpa(topRes.average)})` : ""}</span></div>
          </div>
        )}
      </div>

      {!hasUsage && s && s.overall.students > 0 && (
        <div className="card">
          <p className="users__note">
            No resource data yet. Upload a file with Student Name, Student Code, Resource and Department columns to see which
            department and resource go with the highest GPAs.
          </p>
        </div>
      )}

      {hasUsage && (
        <>
          <div className="reports__grid">
            <div className="card">
              <h3>Average GPA by department</h3>
              <div className="chart"><Chart kind="bar" data={bars(depts)} title="Average GPA by department" width={440} height={260} /></div>
            </div>
            <div className="card">
              <h3>Average GPA by resource</h3>
              <div className="chart"><Chart kind="bar" data={bars(resources)} title="Average GPA by resource" width={440} height={260} /></div>
            </div>
          </div>
          <RankTable title="Departments, highest average GPA first" rows={depts} overall={overall} />
          <RankTable title="Resources, highest average GPA first" rows={resources} overall={overall} />
        </>
      )}
    </div>
  );
}
