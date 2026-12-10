import Chart from "./Chart";

// What a guest sees instead of the dashboard. EVERYTHING here is made up and lives in this file:
// it never calls the API, so a guest has no way to reach real data from this screen.
const SAMPLE = {
  kpis: [
    { label: "Documents", value: "128" },
    { label: "Tables", value: "342" },
    { label: "Rows of data", value: "18,450" },
  ],
  running: {
    labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"],
    series: [{ name: "Total uses", unit: null, values: [40, 95, 180, 260, 390, 470, 610, 720] }],
  },
  byDepartment: {
    labels: ["Sample Dept A", "Sample Dept B", "Sample Dept C", "Sample Dept D"],
    series: [{ name: "Uses", unit: null, values: [310, 240, 120, 50] }],
  },
  recent: [
    { name: "sample-usage-report.csv", type: "CSV", rows: 1250 },
    { name: "sample-resources.xlsx", type: "Excel", rows: 840 },
    { name: "sample-visits.csv", type: "CSV", rows: 96 },
  ],
};

const Sample = () => <span className="pill pill--pending">Sample data</span>;

export default function GuestPreview() {
  return (
    <>
      <div className="guest-banner" role="note">
        <h2>You can't see any real data</h2>
        <p>
          You're signed in as a guest, and you're not part of the organization, so you can't see anything on this
          dashboard. Everything below is made-up sample data to show you what the dashboard looks like.
        </p>
        <p>If you should have access, ask an admin to change your role.</p>
      </div>

      <div className="guest-demo" aria-label="Sample dashboard, not real data">
        <div className="kpis">
          {SAMPLE.kpis.map((k) => (
            <div key={k.label} className="card kpi"><strong>{k.value}</strong><span>{k.label} (sample)</span></div>
          ))}
        </div>

        <div className="dash-grid">
          <div className="card">
            <div className="card__head"><h2>Running total over time</h2><Sample /></div>
            <div className="chart"><Chart kind="area" data={SAMPLE.running} title="Sample running total" width={440} height={260} /></div>
          </div>
          <div className="card">
            <div className="card__head"><h2>Total use by department</h2><Sample /></div>
            <div className="chart"><Chart kind="hbar" data={SAMPLE.byDepartment} title="Sample use by department" width={440} height={260} /></div>
          </div>
        </div>

        <div className="card">
          <div className="card__head"><h2>Recent uploads</h2><Sample /></div>
          <ul className="recent">
            {SAMPLE.recent.map((d) => (
              <li key={d.name}>
                <span className="docs__name">{d.name}</span>
                <span className="pill pill--shipped">{d.type}</span>
                <small>{d.rows.toLocaleString()} rows · sample</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
