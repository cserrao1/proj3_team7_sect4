import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Chart from "./Chart";
import { BUDGET_TYPES, TYPE_LABELS, WARN_AT, budgetRows } from "../../server/periods.js";

// Budget vs. spending for one department, by month, academic-year quarter (Q1 = Jul-Sep) or academic year
// (Jul-Jun). Spending is the Finances number: each resource use is charged that resource's cost per use
// (set by an admin on the Catalog page). Used by the Budgeting page and by a department head's Budget tab.
// The period rules live in server/periods.js, shared with the API.

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export { WARN_AT };
const PERIOD_WORD = { month: "month", quarter: "quarter", year: "academic year" };

// GET /api/budgets, reloadable.
export function useBudgets() {
  const [data, setData] = useState(null); // null = loading
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    api.get("/api/budgets").then(setData).catch((e) => {
      setError(e.message);
      setData({ departments: [], budgets: [], spending: [], undatedSpending: [] });
    });
  }, []);
  useEffect(load, [load]);
  return { data, error, reload: load };
}

// Kept for older callers: the monthly rows.
export const budgetMonths = (data, department) => budgetRows(data, department, "month");

const pctText = (used) => (used == null ? "—" : used === Infinity ? "over (budget is $0)" : `${Math.round(used * 1000) / 10}%`);
function Progress({ used, level }) {
  if (used == null) return <span className="users__muted">No budget set</span>;
  const width = Math.min(100, used === Infinity ? 100 : used * 100);
  return (
    <div className={`budget__bar budget__bar--${level}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(used, 9.99) * 100)}>
      <span style={{ width: `${width}%` }} />
    </div>
  );
}

// Inline budget editor for one month.
function BudgetCell({ department, row, onSaved, readOnly }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function start() {
    setValue(row.budget == null ? "" : String(row.budget));
    setError("");
    setEditing(true);
  }
  async function save(e) {
    e.preventDefault();
    const text = value.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return setError("Enter zero or more, with at most 2 decimals.");
    setSaving(true);
    try {
      await api.put(`/api/budgets/${encodeURIComponent(department)}/${row.period}`, { amount: text });
      setEditing(false);
      onSaved?.(`Budget for ${row.label} saved.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (readOnly) {
    return <span className="budget__cell">{row.budget == null ? <span className="users__muted">Not set</span> : usd.format(row.budget)}</span>;
  }
  if (!editing) {
    return (
      <span className="budget__cell">
        {row.budget == null ? <span className="users__muted">Not set</span> : usd.format(row.budget)}{" "}
        <button className="link" onClick={start} aria-label={`Edit the budget for ${row.label}`}>{row.budget == null ? "Set" : "Edit"}</button>
      </span>
    );
  }
  return (
    <form className="budget__edit" onSubmit={save}>
      <span>$</span>
      <input
        type="text"
        inputMode="decimal"
        autoFocus
        value={value}
        disabled={saving}
        aria-label={`Budget for ${row.label}`}
        onChange={(e) => { setValue(e.target.value.replace(/[^\d.]/g, "")); setError(""); }}
        onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
      />
      <button className="btn-accent" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      <button className="btn-ghost" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
      {error && <small className="budget__error" role="alert">{error}</small>}
    </form>
  );
}

export function PlaceholderNote() {
  return (
    <p className="users__note">
      Spending is each use of a resource charged at that resource's cost per use, which an admin sets on the
      Catalog page. A cost change also applies to past uses.
    </p>
  );
}

export default function BudgetView({ department, data, onSaved }) {
  const [type, setType] = useState("month");
  const readOnly = data.canEdit === false;
  const word = PERIOD_WORD[type];
  const rows = budgetRows(data, department, type);
  const undated = data.undatedSpending?.find((u) => u.department === department);

  const chart = {
    labels: rows.map((r) => r.label),
    series: [
      { name: "Spent", unit: "$", values: rows.map((r) => r.spent) },
      { name: "Budget", unit: "$", values: rows.map((r) => r.budget) },
    ],
  };

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Budget period">
        {BUDGET_TYPES.map((t) => (
          <button key={t} role="tab" aria-selected={type === t} className={`tab ${type === t ? "is-active" : ""}`} onClick={() => setType(t)}>
            {TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      <div className="card">
        <h3>{department}: budget by {word}</h3>
        {readOnly && <p className="users__note">You can view this budget. Only an admin or your department head can change it.</p>}
        <div className="table-wrap">
          <table className="budget__table">
            <thead>
              <tr><th>{TYPE_LABELS[type]}</th><th>Budget</th><th>Spent</th><th>Remaining</th><th>Used</th><th>End of {word}</th></tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.period} className={`${r.status === "current" ? "budget__row--current" : ""} ${r.over ? "budget__row--over" : ""}`}>
                  <td>{r.label}{r.status === "current" && <small className="users__muted"> (this {word})</small>}</td>
                  <td><BudgetCell department={department} row={r} onSaved={onSaved} readOnly={readOnly} /></td>
                  <td>{usd.format(r.spent)}</td>
                  <td className={r.remaining != null && r.remaining < 0 ? "budget__neg" : ""}>
                    {r.remaining == null ? "—" : r.remaining < 0 ? `Over by ${usd.format(-r.remaining)}` : usd.format(r.remaining)}
                  </td>
                  <td className="budget__used">
                    <Progress used={r.used} level={r.level} />
                    <small className={`budget__pct budget__pct--${r.level}`}>{pctText(r.used)}</small>
                  </td>
                  <td>
                    {r.status === "past" && <span className="users__muted">Ended: {usd.format(r.spent)}</span>}
                    {r.status === "future" && <span className="users__muted">Not started</span>}
                    {/* Shown once 7 days of the period have passed (earlier estimates swing too much). */}
                    {r.estimate && r.estimate.day > 7 && (
                      <small className="users__muted" title={`Spending so far at the same daily pace (day ${r.estimate.day} of ${r.estimate.days})`}>
                        On pace for {usd.format(Math.round(r.estimate.amount))}
                      </small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="users__note">
          Spent counts uses dated in that {word}. Quarters and academic years follow the July–June year
          (Q1 Jul–Sep, Q2 Oct–Dec, Q3 Jan–Mar, Q4 Apr–Jun), and each budget type is set on its own. "Used" warns at
          80% and shows red once spending is over the budget. "On pace for" (shown after the first 7 days) is an estimate:
          spending so far divided by the days gone, times the days in the {word}. Data uploaded later can change it.
        </p>
        {undated && (
          <p className="users__note">{usd.format(undated.spent)} of {department}'s spending has no date, so it isn't counted in any {word}.</p>
        )}
      </div>

      <div className="card">
        <h3>Spent against budget</h3>
        <div className="chart"><Chart kind="bar" data={chart} title={`${department}: spent against budget by ${word}`} width={680} height={280} /></div>
        {rows.every((r) => r.budget == null) && (
          <p className="users__note">No {word} budgets set yet{readOnly ? "." : ": set one in the table above to compare."}</p>
        )}
      </div>
    </>
  );
}

// Admin overview: every department's current month, quarter and academic year; over-budget rows in red, and the
// heading counts them ("Budgets (1 over)").
export function BudgetOverview({ data, onPick }) {
  const rows = data.overview || [];
  if (!rows.length) return null;
  const overCount = rows.filter((r) => r.over).length;
  return (
    <div className="card">
      <h3>Budgets{overCount > 0 && <span className="budget__neg"> ({overCount} over)</span>}</h3>
      <p className="users__note">Every department's current month, quarter and academic year.</p>
      <div className="table-wrap">
        <table className="budget__table">
          <thead><tr><th>Department</th><th>Period</th><th>Budget</th><th>Spent</th><th>Remaining</th><th>Used</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.department}|${r.periodType}`} className={r.over ? "budget__row--over" : ""}>
                <td><button className="link" onClick={() => onPick?.(r.department)}>{r.department}</button></td>
                <td>{TYPE_LABELS[r.periodType]}: {r.label}</td>
                <td>{r.budget == null ? <span className="users__muted">Not set</span> : usd.format(r.budget)}</td>
                <td>{usd.format(r.spent)}</td>
                <td className={r.remaining != null && r.remaining < 0 ? "budget__neg" : ""}>
                  {r.remaining == null ? "—" : r.remaining < 0 ? `Over by ${usd.format(-r.remaining)}` : usd.format(r.remaining)}
                </td>
                <td><small className={`budget__pct budget__pct--${r.level}`}>{r.budget == null ? "—" : r.over ? "Over budget" : pctText(r.used ?? 0)}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
