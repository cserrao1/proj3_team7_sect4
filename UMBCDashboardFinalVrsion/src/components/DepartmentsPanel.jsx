import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Chart from "./Chart";

// All departments on one page: one chart each showing which resources that department used.
// (Each department also has its own page in the sidebar with more detail.)
export default function DepartmentsPanel({ onOpenDepartment }) {
  const [report, setReport] = useState(null); // null = loading
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    api
      .get("/api/reports/resources")
      .then(setReport)
      .catch((e) => {
        setError(e.message);
        setReport({ departmentResources: [], totals: { uses: 0 } });
      });
  }, []);
  useEffect(load, [load]);

  if (!report) return <div className="card"><p className="users__note">Loading…</p></div>;

  const depts = report.departmentResources || [];
  const anyUse = depts.some((d) => d.uses > 0);

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Departments</h2>
          <button className="btn-ghost" onClick={load}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        {!anyUse ? (
          <p className="users__note">
            No department data yet. Upload a file on the Documents page with Resource and Department columns (for example
            Student Name, Student Code, Resource, Department, Date) and each department's chart will appear here.
          </p>
        ) : (
          <p className="users__note">
            One chart per department: how many times that department used each resource. Every resource on the server's
            list is shown, including ones with no use yet. Open a department from the sidebar, or use "Open page", for its
            money, students and timeline.
            {report.noDepartment > 0 && ` ${report.noDepartment} row${report.noDepartment === 1 ? " has" : "s have"} no department and ${report.noDepartment === 1 ? "isn't" : "aren't"} counted here.`}
          </p>
        )}
      </div>

      {anyUse && (
        <div className="reports__grid">
          {depts.map((d) => (
            <div className="card" key={d.name}>
              <div className="card__head">
                <h3>{d.name} <span className="users__muted">· {d.uses} use{d.uses === 1 ? "" : "s"}</span></h3>
                {onOpenDepartment && <button className="link" onClick={() => onOpenDepartment(d.name)}>Open page</button>}
              </div>
              {d.uses === 0 ? (
                <p className="users__note">No resources used yet.</p>
              ) : (
                <div className="chart">
                  <Chart
                    kind="hbar"
                    data={{ labels: d.resources.map((r) => r.name), series: [{ name: "Uses", unit: null, values: d.resources.map((r) => r.uses) }] }}
                    title={`Resources used by ${d.name}`}
                    width={440}
                    height={Math.max(220, d.resources.length * 36 + 60)}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
