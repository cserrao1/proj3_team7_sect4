import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Chart from "./Chart";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

// One series of dollar amounts keyed by name, in the shape the chart engine expects ("$" is the unit).
const money = (items, label = "Spent", pick = (i) => i.spent) => ({
  labels: items.map((i) => i.name),
  series: [{ name: label, unit: "$", values: items.map(pick) }],
});

// Money used by each department: every use of a resource is charged that resource's value.
export default function FinancesPanel() {
  const [report, setReport] = useState(null); // null = loading
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    api
      .get("/api/reports/resources")
      .then(setReport)
      .catch((e) => {
        setError(e.message);
        setReport({ totals: { uses: 0 }, finance: null });
      });
  }, []);
  useEffect(load, [load]);

  if (!report) return <div className="card"><p className="users__note">Loading…</p></div>;

  const fin = report.finance;
  const uses = report.totals.uses;
  const hasSpend = !!fin && uses > 0;

  const depts = fin?.byDepartment || [];
  const top = depts.reduce((best, d) => (d.spent > (best?.spent ?? -1) ? d : best), null);

  // Running total of money spent: each point is everything spent up to and including that day
  // (or month, when there are more than 40 distinct days).
  const running = (() => {
    if (!fin) return null;
    const points = fin.byDate.length <= 40 ? fin.byDate : fin.byMonth;
    let sum = 0;
    return { labels: points.map((p) => p.name), series: [{ name: "Total spent", unit: "$", values: points.map((p) => Math.round((sum += p.spent) * 100) / 100) }] };
  })();

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Finances</h2>
          <button className="btn-ghost" onClick={load}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        <p className="users__note">
          Each resource has a demo value per use, from $5 to $50 (set on the server). Every time a department uses a resource, it is
          charged that value, and the pages below add it up. Values are changed in <code>server/catalog.js</code>.
        </p>

        {fin && fin.prices.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Resource</th><th>Value per use</th><th>Times used</th><th>Total spent</th></tr></thead>
              <tbody>
                {fin.prices.map((p) => {
                  const row = fin.byResource.find((r) => r.name === p.name);
                  return (
                    <tr key={p.name}>
                      <td>{p.name}</td>
                      <td>{usd.format(p.value)}</td>
                      <td>{row ? row.uses : 0}</td>
                      <td>{usd.format(row ? row.spent : 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!hasSpend ? (
          <p className="users__note">
            No spending yet. Upload a file on the Documents page with Resource and Department columns and the money charts
            will appear here.
          </p>
        ) : (
          <div className="reports__stats">
            <div><strong>{usd.format(fin.totalSpent)}</strong><span>total spent</span></div>
            <div><strong>{uses}</strong><span>resource uses</span></div>
            <div><strong>{usd.format(fin.totalSpent / uses)}</strong><span>average per use</span></div>
            <div><strong>{top && top.spent > 0 ? top.name : "—"}</strong><span>spent the most{top && top.spent > 0 ? ` (${usd.format(top.spent)})` : ""}</span></div>
          </div>
        )}
        {hasSpend && fin.unpricedUses > 0 && (
          <p className="docs__warn">
            {fin.unpricedUses} use{fin.unpricedUses === 1 ? " is" : "s are"} of a resource that isn't on the server's list, so
            {fin.unpricedUses === 1 ? " it is" : " they are"} counted as $0.
          </p>
        )}
      </div>

      {hasSpend && (
        <>
          <div className="reports__grid">
            <div className="card">
              <h3>Money used by department</h3>
              <div className="chart"><Chart kind="bar" data={money(depts)} title="Money used by department" width={440} height={260} /></div>
            </div>
            <div className="card">
              <h3>Share of spending by department</h3>
              <div className="chart"><Chart kind="donut" data={money(depts)} title="Share of spending by department" width={440} height={260} /></div>
            </div>
            <div className="card">
              <h3>Money used by resource</h3>
              <div className="chart"><Chart kind="hbar" data={money(fin.byResource)} title="Money used by resource" width={440} height={Math.max(220, fin.byResource.length * 36 + 60)} /></div>
            </div>
            <div className="card">
              <h3>Running total spent</h3>
              <div className="chart"><Chart kind={running.labels.length > 1 ? "area" : "bar"} data={running} title="Running total spent" width={440} height={260} /></div>
            </div>
          </div>

          <div className="card">
            <h3>Department totals</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Department</th><th>Resource uses</th><th>Total spent</th><th>Average per use</th></tr></thead>
                <tbody>
                  {depts.map((d) => (
                    <tr key={d.name}>
                      <td>{d.name}</td>
                      <td>{d.uses}</td>
                      <td>{usd.format(d.spent)}</td>
                      <td>{d.uses ? usd.format(d.spent / d.uses) : <span className="users__muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <h3 className="dash-section">Each department's spending by resource</h3>
          <div className="reports__grid">
            {depts.map((d) => (
              <div className="card" key={d.name}>
                <h3>{d.name} <span className="users__muted">· {usd.format(d.spent)}</span></h3>
                {d.spent === 0 ? (
                  <p className="users__note">No spending yet.</p>
                ) : (
                  <div className="chart">
                    <Chart kind="hbar" data={money(d.resources)} title={`Money used by ${d.name}`} width={440} height={Math.max(220, d.resources.length * 36 + 60)} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
