import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import AdminForecastChart from "./AdminForecastChart";
import { api } from "../lib/api";
import Chart from "./Chart";
import PeriodCompare from "./PeriodCompare";

const TYPE_NAMES = { pdf: "PDF", csv: "CSV", xlsx: "Excel", json: "JSON" };

// The dashboard: everything on it comes from the uploaded documents.
export default function DashboardHome({ onOpenDocument, onGoDocuments, onToast }) {
  const { can, role } = useAuth(); // `user` is only the display name
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [usage, setUsage] = useState(null); // resource use numbers (null if unavailable)

  const load = useCallback(async () => {
    try {
      setData(await api.get("/api/dashboard"));
      setError("");
      api.get("/api/reports/resources").then(setUsage).catch(() => setUsage(null));
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div className="card"><p className="docs__warn">{error}</p></div>;
  if (!data) return <p className="users__note">Loading…</p>;

  const { summary, recent } = data;
  const byType = Object.entries(summary.byType);
  const typeData = {
    kind: "donut",
    labels: byType.map(([t]) => TYPE_NAMES[t] || t),
    series: [{ name: "Documents", unit: null, values: byType.map(([, n]) => n) }],
  };

  // One bar per name, in the shape the charts expect.
  const totalBy = (items) => ({
    labels: items.map((i) => i.name),
    series: [{ name: "Uses", unit: null, values: items.map((i) => i.uses) }],
  });

  // Running total: each point is everything used up to and including that day (or month, for long histories).
  const running = (() => {
    if (!usage) return { labels: [], series: [{ name: "Total uses", unit: null, values: [] }] };
    const points = usage.byDate.length <= 40 ? usage.byDate : usage.byMonth;
    let sum = 0;
    return {
      labels: points.map((p) => p.name),
      series: [{ name: "Total uses", unit: null, values: points.map((p) => (sum += p.uses)) }],
    };
  })();

  // Running total of resource uses over time, for the admin-only forecast (by day, or by month if there are many days).
  const adminForecastSeries = (() => {
    const srcPoints = usage?.byDate?.length ? (usage.byDate.length <= 40 ? usage.byDate : usage.byMonth) : [];
    let running = 0;
    return srcPoints.map((p, idx) => ({
      label: p.name || `P${idx + 1}`,
      value: (running += Number(p.uses ?? p.value ?? 0)),
    }));
  })();

  if (summary.documents === 0) {
    return (
      <div className="card empty">
        <h2>No data yet</h2>
        <p>
          This dashboard is built from the files you upload. {can("upload")
            ? "Upload a CSV or Excel (.xlsx) file and its totals and charts will appear here."
            : "Ask a department head, department worker or admin to upload a file."}
        </p>
        {can("upload") && <button className="btn-accent" onClick={onGoDocuments}>Upload a file</button>}
      </div>
    );
  }

  return (
    <>
      <div className="kpis">
        <div className="card kpi"><strong>{summary.documents.toLocaleString()}</strong><span>Documents</span></div>
        <div className="card kpi"><strong>{summary.tables.toLocaleString()}</strong><span>Tables</span></div>
        <div className="card kpi"><strong>{summary.rows.toLocaleString()}</strong><span>Rows of data</span></div>
        <div className="card kpi kpi--small">
          <strong>{summary.lastUploadAt ? new Date(summary.lastUploadAt).toLocaleDateString() : "—"}</strong>
          <span>Last upload</span>
        </div>
      </div>

      {usage?.comparison && usage.totals.uses > 0 && (
        <PeriodCompare comparison={usage.comparison} title={role === "department_worker" ? "Your department: this period vs last" : "This period vs last period"} />
      )}

      <div className="card__head dash-section"><h2>Cumulative resource use</h2></div>
      {!usage || usage.totals.uses === 0 ? (
        <div className="card empty">
          <p>
            Resource charts appear here once you upload a file with <strong>Resource</strong> and <strong>Department</strong> columns
            (for example Student Name, Student Code, Resource, Department, Date).
          </p>
        </div>
      ) : (
        <>
          <div className="dash-grid">
            <div className="card">
              <div className="card__head"><h2>Running total over time</h2></div>
              <div className="chart"><Chart kind={running.labels.length > 1 ? "area" : "bar"} data={running} title="Running total of resource use" width={440} height={260} /></div>
              <p className="users__note">{usage.totals.uses.toLocaleString()} uses in total, from {usage.totals.documents} document{usage.totals.documents === 1 ? "" : "s"}.</p>
            </div>
            <div className="card">
              <div className="card__head"><h2>Total use by resource</h2></div>
              <div className="chart"><Chart kind="hbar" data={totalBy(usage.byResource)} title="Total use by resource" width={440} height={Math.max(220, usage.byResource.length * 36 + 60)} /></div>
            </div>
          </div>
          <div className="dash-grid">
            <div className="card">
              <div className="card__head"><h2>Total use by department</h2></div>
              <div className="chart"><Chart kind="hbar" data={totalBy(usage.byDepartment)} title="Total use by department" width={440} height={Math.max(220, usage.byDepartment.length * 40 + 60)} /></div>
            </div>
            <div className="card">
              <div className="card__head"><h2>Share of use by resource</h2></div>
              <div className="chart"><Chart kind="donut" data={totalBy(usage.byResource)} title="Share of use by resource" width={440} height={260} /></div>
            </div>
          </div>
        </>
      )}

      <div className="dash-grid">
        <div className="card">
          <div className="card__head"><h2>Documents by type</h2></div>
          <div className="chart"><Chart kind="donut" data={typeData} title="Documents by type" width={440} height={240} /></div>
        </div>
        <div className="card">
          <div className="card__head"><h2>Recent uploads</h2><button className="link" onClick={onGoDocuments}>All documents</button></div>
          <ul className="recent">
            {recent.map((d) => (
              <li key={d.id}>
                <button className="link docs__name" onClick={() => onOpenDocument(d.id)}>{d.name}</button>
                <span className="pill pill--shipped">{TYPE_NAMES[d.type] || d.type}</span>
                <small>{d.rowCount.toLocaleString()} rows · {d.uploadedBy || "removed user"} · {new Date(d.uploadedAt).toLocaleDateString()}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {role === "admin" && <AdminForecastChart title="Big-Picture Activity Forecast (estimate)" data={adminForecastSeries} />}
    </>
  );
}
