import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Chart from "./Chart";
import { DepartmentMeasures } from "./ReachMeasures";
import { useAuth } from "../AuthContext";
import BudgetView, { PlaceholderNote, useBudgets } from "./BudgetView";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const SHOWN_STUDENTS = 200;

// Departments whose page also shows a short description and the reach / repeat-use measures.
const DESCRIPTIONS = {
  "Retriever Care": "UMBC's care coordination and early-intervention team supporting student wellbeing and mental health.",
  "Retriever Essentials": "A faculty, staff and student partnership tackling food insecurity at UMBC.",
};

const bars = (items, label, unit, pick) => ({
  labels: items.map((i) => i.name),
  series: [{ name: label, unit, values: items.map(pick) }],
});

// A head's own department page has tabs; everyone else (and other departments) sees Overview only.
const TABS = [
  { id: "overview", label: "Overview" },
  { id: "spending", label: "Spending by resource" },
  { id: "students", label: "Students" },
  { id: "budget", label: "Budget" },
];
const sameName = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// The Budget tab: this department's months from /api/budgets (the server only allows a head their own).
function BudgetTab({ department, onToast }) {
  const { data, error, reload } = useBudgets();
  if (!data) return <div className="card"><p className="users__note">Loading…</p></div>;
  return (
    <>
      <div className="card">
        <div className="card__head"><h3>Budget</h3><button className="btn-ghost" onClick={reload}>Refresh</button></div>
        {error && <p className="docs__warn">{error}</p>}
        <PlaceholderNote />
      </div>
      {data.departments.includes(department) && (
        <BudgetView department={department} data={data} onSaved={(msg) => { onToast?.(msg); reload(); }} />
      )}
    </>
  );
}

// One department's own page: the resources it used, the money that came to, and which students used them.
export default function DepartmentPage({ name, onToast }) {
  const { role, profile, seesStudents } = useAuth();
  const ownHead = role === "department_head" && sameName(profile?.department, name);
  const [tab, setTab] = useState("overview");
  useEffect(() => setTab("overview"), [name]);
  const [report, setReport] = useState(null); // null = loading
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    api
      .get("/api/reports/resources")
      .then(setReport)
      .catch((e) => {
        setError(e.message);
        setReport({ departmentDetails: [], finance: null, totals: { uses: 0 } });
      });
  }, []);
  useEffect(() => {
    setReport(null);
    load();
  }, [load, name]);

  if (!report) return <div className="card"><p className="users__note">Loading…</p></div>;

  const d = (report.departmentDetails || []).find((x) => x.name === name);
  if (!d) {
    return (
      <div className="card">
        {error && <p className="docs__warn">{error}</p>}
        <p className="users__note">No data found for {name}.</p>
      </div>
    );
  }

  const description = DESCRIPTIONS[d.name];
  const totalSpent = report.finance?.totalSpent || 0;
  const share = totalSpent > 0 ? Math.round((d.spent / totalSpent) * 100) : 0;
  const used = d.resources.filter((r) => r.uses > 0);

  // Running total of money spent by this department, day by day (or month by month for long histories).
  const running = (() => {
    const byMonth = new Map();
    for (const p of d.byDate) byMonth.set(p.name.slice(0, 7), (byMonth.get(p.name.slice(0, 7)) || 0) + p.spent);
    const points = d.byDate.length <= 40 ? d.byDate : [...byMonth].map(([n, spent]) => ({ name: n, spent }));
    let sum = 0;
    return {
      labels: points.map((p) => p.name),
      series: [{ name: "Total spent", unit: "$", values: points.map((p) => Math.round((sum += p.spent) * 100) / 100) }],
    };
  })();

  const usesChart = (
    <div className="card">
      <h3>Resources used</h3>
      <div className="chart"><Chart kind="hbar" data={bars(d.resources, "Uses", null, (r) => r.uses)} title={`Resources used by ${d.name}`} width={440} height={Math.max(220, d.resources.length * 36 + 60)} /></div>
    </div>
  );
  const moneyChart = (
    <div className="card">
      <h3>Money used by resource</h3>
      <div className="chart"><Chart kind="hbar" data={bars(d.resources, "Spent", "$", (r) => r.spent)} title={`Money used by ${d.name}`} width={440} height={Math.max(220, d.resources.length * 36 + 60)} /></div>
    </div>
  );
  const resourcesTable = (
    <div className="card">
      <h3>Resources</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Resource</th><th>Value per use</th><th>Times used</th><th>Money used</th></tr></thead>
          <tbody>
            {d.resources.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td>{r.name.startsWith("Other") ? <span className="users__muted">—</span> : usd.format(r.value)}</td>
                <td>{r.uses}</td>
                <td>{usd.format(r.spent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
  const studentsCard = (
    <div className="card">
      <h3>Students who used {d.name}'s resources</h3>
      {d.students.length === 0 ? (
        <p className="users__note">The uploaded files don't have student name columns for this department.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Student</th><th>Code</th><th>Times used</th><th>Money used</th></tr></thead>
              <tbody>
                {d.students.slice(0, SHOWN_STUDENTS).map((s, i) => (
                  <tr key={`${i}|${s.name}|${s.code}`}>
                    <td>{seesStudents ? s.name : "[Redacted]"}</td>
                    <td>{!seesStudents ? "[Redacted]" : s.code || <span className="users__muted">—</span>}</td>
                    <td>{s.uses}</td>
                    <td>{usd.format(s.spent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.students.length > SHOWN_STUDENTS && (
            <p className="users__note">Showing the {SHOWN_STUDENTS} students who used the most. {d.students.length - SHOWN_STUDENTS} more not shown.</p>
          )}
        </>
      )}
    </div>
  );
  const noUses = <div className="card"><p className="users__note">{d.name} hasn't used any resources yet.</p></div>;

  // Overview: the department page as it was before tabs.
  const overview = (
    <>
      <div className="card">
        <div className="card__head">
          <h2>{d.name}</h2>
          <button className="btn-ghost" onClick={load}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        {description && <p className="dept__description">{description}</p>}
        {d.uses === 0 ? (
          <p className="users__note">
            {d.name} hasn't used any resources yet. Upload a file on the Documents page where the Department column says
            "{d.name}" and its charts will appear here.
          </p>
        ) : (
          <div className="reports__stats">
            <div><strong>{usd.format(d.spent)}</strong><span>money used</span></div>
            <div><strong>{d.uses}</strong><span>resource uses</span></div>
            <div><strong>{d.students.length}</strong><span>students</span></div>
            <div><strong>{share}%</strong><span>of all spending</span></div>
          </div>
        )}
      </div>

      {description && <DepartmentMeasures name={d.name} reach={report.reach} />}

      {d.uses > 0 && (
        <>
          <div className="reports__grid">
            {usesChart}
            {moneyChart}
            <div className="card">
              <h3>Share of use by resource</h3>
              <div className="chart"><Chart kind="donut" data={bars(d.resources, "Uses", null, (r) => r.uses)} title={`Share of ${d.name}'s use`} width={440} height={260} /></div>
            </div>
            <div className="card">
              <h3>Running total spent</h3>
              <div className="chart">
                {running.labels.length > 0
                  ? <Chart kind={running.labels.length > 1 ? "area" : "bar"} data={running} title={`Running total spent by ${d.name}`} width={440} height={260} />
                  : <p className="users__note">No dates in the uploaded data, so there's no timeline.</p>}
              </div>
            </div>
          </div>

          {resourcesTable}
          {studentsCard}
        </>
      )}
    </>
  );

  if (!ownHead) return <div className="panel">{overview}</div>;

  return (
    <div className="panel">
      <div className="tabs" role="tablist" aria-label={`${d.name} sections`}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? "is-active" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "overview" && overview}
      {tab === "spending" && (d.uses === 0 ? noUses : (
        <>
          <div className="reports__grid">{usesChart}{moneyChart}</div>
          {resourcesTable}
        </>
      ))}
      {tab === "students" && (d.uses === 0 ? noUses : studentsCard)}
      {tab === "budget" && <BudgetTab department={d.name} onToast={onToast} />}
    </div>
  );
}
