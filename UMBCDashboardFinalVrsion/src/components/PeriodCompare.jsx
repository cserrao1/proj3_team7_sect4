import { useState } from "react";
import Chart from "./Chart";

// This week / month / quarter so far against the previous one over the same number of days, from the
// report's `comparison` (server/reports.js comparePeriods). Quarters follow the July-June academic year.
// A department worker's numbers are their own department only (the server limits them).

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const TYPES = [["week", "Week"], ["month", "Month"], ["quarter", "Quarter"]];
const WORD = { week: "week", month: "month", quarter: "quarter" };
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Change({ value, money }) {
  const { change, pct, previous } = value;
  if (change === 0) return <small className="compare__change">no change</small>;
  const up = change > 0;
  const amount = money ? usd.format(Math.abs(change)) : Math.abs(change).toLocaleString("en-US");
  return (
    <small className={`compare__change compare__change--${up ? "up" : "down"}`}>
      {up ? "▲" : "▼"} {amount}{pct == null ? (previous === 0 ? " (none before)" : "") : ` (${up ? "+" : "−"}${Math.abs(Math.round(pct * 1000) / 10)}%)`}
    </small>
  );
}

function Tile({ label, value, money, fullPrevious }) {
  const fmt = (n) => (money ? usd.format(n) : n.toLocaleString("en-US"));
  return (
    <div className="compare__tile">
      <span className="compare__label">{label}</span>
      <strong className="compare__value">{fmt(value.current)}</strong>
      <Change value={value} money={money} />
      <small className="users__muted">vs {fmt(value.previous)} at the same point last time · {fmt(fullPrevious)} in full</small>
    </div>
  );
}

export default function PeriodCompare({ comparison, title = "This period vs last period" }) {
  const [type, setType] = useState("month");
  const c = comparison?.[type];
  if (!c) return null;
  const word = WORD[type];
  const rows = c.byDepartment.filter((d) => d.uses.current || d.uses.previous);
  const resources = c.byResource.filter((d) => d.uses.current || d.uses.previous);
  const chart = {
    labels: rows.map((d) => d.name),
    series: [
      { name: `This ${word}`, unit: null, values: rows.map((d) => d.uses.current) },
      { name: `Last ${word} (same days)`, unit: null, values: rows.map((d) => d.uses.previous) },
    ],
  };
  return (
    <div className="card compare">
      <div className="card__head">
        <h3>{title}</h3>
        <div className="tabs" role="tablist" aria-label="Compare by">
          {TYPES.map(([t, label]) => (
            <button key={t} role="tab" aria-selected={type === t} className={`tab ${type === t ? "is-active" : ""}`} onClick={() => setType(t)}>{label}</button>
          ))}
        </div>
      </div>
      <p className="users__note">
        <strong>{c.current.label}</strong> so far ({shortDay(c.current.from)}–{shortDay(c.current.to)}, day {c.current.days} of {c.current.totalDays})
        against <strong>{c.previous.label}</strong> over the same {c.previous.days} day{c.previous.days === 1 ? "" : "s"} ({shortDay(c.previous.from)}–{shortDay(c.previous.to)}).
        {type === "quarter" && " Quarters follow the July–June academic year (Q1 Jul–Sep)."} Uses without a date aren't counted.
      </p>
      <div className="compare__tiles">
        <Tile label="Uses" value={c.totals.uses} fullPrevious={c.previousFull.uses} />
        <Tile label="Spent" value={c.totals.spent} money fullPrevious={c.previousFull.spent} />
        <Tile label="Students" value={c.totals.students} fullPrevious={c.previousFull.students} />
      </div>
      {rows.length === 0 ? (
        <p className="users__note">No dated uses in either {word} yet.</p>
      ) : (
        <>
          <div className="chart"><Chart kind="bar" data={chart} title={`Uses by department: this ${word} vs last`} width={680} height={260} /></div>
          <div className="reports__grid">
            {[["Department", rows], ["Resource", resources]].map(([label, list]) => (
              <div className="table-wrap" key={label}>
                <table className="budget__table">
                  <thead><tr><th>{label}</th><th>Uses (this / last)</th><th>Spent (this / last)</th></tr></thead>
                  <tbody>
                    {list.map((d) => (
                      <tr key={d.name}>
                        <td>{d.name}</td>
                        <td>{d.uses.current} / {d.uses.previous} <Change value={d.uses} /></td>
                        <td>{usd.format(d.spent.current)} / {usd.format(d.spent.previous)} <Change value={d.spent} money /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
