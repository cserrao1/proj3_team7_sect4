import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import Chart from "../components/Chart";
import "./Dashboard.css";

// The guest view (no login): totals from GET /api/public/summary only. No names, codes,
// documents, per-student numbers or money.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1] || m.slice(5, 7)} ${m.slice(0, 4)}`;
const counts = (items, label = "Uses") => ({
  labels: items.map((i) => i.name),
  series: [{ name: label, unit: null, values: items.map((i) => i.uses) }],
});

export default function GuestSummary() {
  const [data, setData] = useState(null); // null = loading
  const [error, setError] = useState("");

  useEffect(() => {
    api.get("/api/public/summary").then(setData).catch((e) => {
      setError(e.status === 404 ? "The guest view is turned off." : e.message);
      setData(false);
    });
  }, []);

  return (
    <div className="dash guest">
      <div className="guest__inner">
        <div className="card">
          <div className="card__head">
            <h2>Guest view</h2>
            <Link className="link" to="/login">Log in for the full dashboard</Link>
          </div>
          <p className="users__note">
            Read-only totals of how resources are used, by month, by resource and by department. Nothing here
            identifies a student.
          </p>
          {error && <p className="docs__warn">{error}</p>}
          {data === null && <p className="users__note">Loading…</p>}
        </div>

        {data && (
          <>
            {data.sampleData && <div className="sample-banner" role="note">Sample data - not real results</div>}
            <div className="card">
              <div className="reports__stats">
                <div><strong>{data.totalUses.toLocaleString()}</strong><span>total uses (all uploaded data)</span></div>
              </div>
            </div>
            {data.totalUses > 0 && (
              <div className="reports__grid">
                {data.byMonth.length > 0 && (
                  <div className="card">
                    <h3>Uses by month</h3>
                    <div className="chart">
                      <Chart kind={data.byMonth.length > 1 ? "line" : "bar"} data={counts(data.byMonth.map((m) => ({ ...m, name: monthLabel(m.name) })))} title="Uses by month" width={440} height={260} />
                    </div>
                  </div>
                )}
                <div className="card">
                  <h3>Uses by resource</h3>
                  <div className="chart"><Chart kind="hbar" data={counts(data.byResource)} title="Uses by resource" width={440} height={Math.max(220, data.byResource.length * 36 + 60)} /></div>
                </div>
                <div className="card">
                  <h3>Uses by department</h3>
                  <div className="chart"><Chart kind="hbar" data={counts(data.byDepartment)} title="Uses by department" width={440} height={Math.max(220, data.byDepartment.length * 40 + 60)} /></div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
