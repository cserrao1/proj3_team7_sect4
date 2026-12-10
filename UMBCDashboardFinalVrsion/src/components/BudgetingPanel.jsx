import { useState } from "react";
import { useAuth } from "../AuthContext";
import BudgetView, { BudgetOverview, PlaceholderNote, useBudgets } from "./BudgetView";

// The Budgeting page (under Finances). Admins see an overview of every department and pick any one; a head
// gets their own (and can set it); a worker sees their own, read-only. The server returns only the
// departments this person may see, and refuses any change they may not make.
export default function BudgetingPanel({ onToast }) {
  const { profile } = useAuth();
  const { data, error, reload } = useBudgets();
  const [picked, setPicked] = useState("");

  if (!data) return <div className="card"><p className="users__note">Loading…</p></div>;

  const departments = data.departments || [];
  const department = departments.includes(picked)
    ? picked
    : departments.find((d) => d === profile?.department) || departments[0] || "";

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Budgeting</h2>
          <button className="btn-ghost" onClick={reload}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        {departments.length > 1 ? (
          <label className="docs__scan">
            Department{" "}
            <select value={department} onChange={(e) => setPicked(e.target.value)}>
              {departments.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        ) : department ? (
          <p className="users__note">Showing your department: <strong>{department}</strong>.</p>
        ) : null}
        <PlaceholderNote />
      </div>

      {departments.length > 1 && <BudgetOverview data={data} onPick={setPicked} />}

      {department && <BudgetView department={department} data={data} onSaved={(msg) => { onToast?.(msg); reload(); }} />}
    </div>
  );
}
