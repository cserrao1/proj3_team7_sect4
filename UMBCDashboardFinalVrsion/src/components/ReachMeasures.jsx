import Chart from "./Chart";

// Reach and repeat-use measures (computed in server/reports.js as `report.reach`), shared by the
// Reports page and the department pages.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (m) => {
  const [y, mo] = m.split("-");
  return `${MONTHS[Number(mo) - 1] || mo} ${y}`;
};
const dayLabel = (d) => {
  const [y, m, day] = d.split("-");
  return `${MONTHS[Number(m) - 1] || m} ${Number(day)}, ${y}`;
};

export const pct = (x) => (x == null ? "—" : `${Math.round(x * 1000) / 10}%`);

export const NO_POPULATION = "Add a population number to see reach";

// The time window every rate covers: all uploaded data (with the dates it spans, when it has any).
export function windowText(win) {
  if (!win) return "All uploaded data";
  const span = win.from && win.to ? ` (${win.from === win.to ? dayLabel(win.from) : `${dayLabel(win.from)} – ${dayLabel(win.to)}`})` : "";
  return `${win.label}${span}`;
}

export function WindowNote({ win }) {
  return <small className="reach__window">{windowText(win)}</small>;
}

// "45.5%" with its time window, or the prompt to add a population.
export function ReachValue({ dept, win }) {
  if (dept.other) return <span className="users__muted">—</span>;
  if (dept.population == null) return <span className="users__muted">{NO_POPULATION}</span>;
  return <>{pct(dept.reach)} <WindowNote win={win} /></>;
}

export function RepeatValue({ item, win }) {
  if (item.repeatShare == null) return <span className="users__muted">— (no students)</span>;
  return <>{pct(item.repeatShare)} <WindowNote win={win} /></>;
}

// Distinct students per month, as a line (a single month shows as a bar, like "Use by month").
export function StudentsByMonthChart({ months, title }) {
  if (!months.length) return <p className="users__note">No dates in the uploaded data, so there's no timeline.</p>;
  const data = {
    labels: months.map((m) => monthLabel(m.name)),
    series: [{ name: "Distinct students", unit: null, values: months.map((m) => m.students) }],
  };
  return <Chart kind={months.length > 1 ? "line" : "bar"} data={data} title={title} width={440} height={260} />;
}

export function ScopeNote({ reach }) {
  if (!reach?.scope) return null;
  return <p className="users__note">Your role shows these measures for {reach.scope} only.</p>;
}

// Uses, distinct students, repeat-use share and reach for each department.
export function DepartmentReachTable({ reach }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Department</th><th>Uses</th><th>Distinct students</th><th>Repeat-use share</th><th>Population</th><th>Reach</th>
          </tr>
        </thead>
        <tbody>
          {reach.byDepartment.map((d) => (
            <tr key={d.name}>
              <td>{d.name}</td>
              <td>{d.uses}</td>
              <td>{d.students}</td>
              <td><RepeatValue item={d} win={reach.window} /></td>
              <td>{d.other ? <span className="users__muted">—</span> : d.population ?? <span className="users__muted">not set</span>}</td>
              <td><ReachValue dept={d} win={reach.window} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ResourceRepeatTable({ items, win }) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Resource</th><th>Uses</th><th>Distinct students</th><th>Repeat-use share</th></tr></thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td>{r.uses}</td>
              <td>{r.students}</td>
              <td><RepeatValue item={r} win={win} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A department page's version: that department's own measures.
export function DepartmentMeasures({ name, reach }) {
  if (!reach) return null;
  const d = reach.byDepartment.find((x) => x.name === name);
  if (!d) {
    return (
      <div className="card">
        <h3>Reach and repeat use</h3>
        <p className="users__note">Your role shows reach and repeat-use measures for {reach.scope || "your own department"} only.</p>
      </div>
    );
  }
  const win = reach.window;
  return (
    <>
      <div className="card">
        <h3>Reach and repeat use</h3>
        <div className="reports__stats">
          <div><strong>{d.uses}</strong><span>uses</span></div>
          <div><strong>{d.students}</strong><span>distinct students</span></div>
          <div>
            <strong>{pct(d.repeatShare)}</strong>
            <span>repeat-use share (students with 2+ uses){d.repeatShare == null ? " · no students yet" : ""}</span>
            <WindowNote win={win} />
          </div>
          <div>
            {d.population == null
              ? <><strong className="reach__missing">—</strong><span>{NO_POPULATION}</span></>
              : <><strong>{pct(d.reach)}</strong><span>reach ({d.students} of {d.population} students)</span></>}
            <WindowNote win={win} />
          </div>
        </div>
        {d.uses === 0 && (
          <p className="users__note">
            No rows in the uploaded data have "{d.name}" in their Department column yet, so these measures are all zero.
          </p>
        )}
      </div>
      {d.uses > 0 && (
        <div className="reports__grid">
          <div className="card">
            <h3>Distinct students per month</h3>
            <div className="chart"><StudentsByMonthChart months={d.byMonth} title={`Distinct students per month at ${d.name}`} /></div>
          </div>
          <div className="card">
            <h3>Repeat use by resource</h3>
            <ResourceRepeatTable items={d.byResource} win={win} />
          </div>
        </div>
      )}
    </>
  );
}
