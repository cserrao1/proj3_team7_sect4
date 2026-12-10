import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

// Admin-only Catalog page: add, rename and deactivate departments and resources, and set each resource's cost
// per use. Every Finances number, chart, report, budget and CSV export uses these values (a cost change also
// applies to past uses). A renamed record keeps its old name as an alias, so uploads written with the old name
// still count under it. A deactivated record leaves the pick lists, but its past data still counts. The server
// checks everything, asks for a second confirmation on big cost changes and logs each change.

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const COST_PATTERN = /^\d+(\.\d{1,2})?$/;

export function useCatalog() {
  const [data, setData] = useState(null); // null = loading
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    api.get("/api/admin/catalog").then(setData).catch((e) => {
      setError(e.message);
      setData({ resources: [], departments: [] });
    });
  }, []);
  useEffect(load, [load]);
  return { data, error, reload: load };
}

// Inline editor for one resource's cost.
function CostCell({ resource, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function start() {
    setValue(String(resource.price));
    setError("");
    setEditing(true);
  }

  async function send(text, confirm) {
    return api.patch(`/api/admin/resources/${resource.id}`, { price: text, ...(confirm ? { confirm: true } : {}) });
  }

  async function save(e) {
    e.preventDefault();
    const text = value.trim();
    if (!COST_PATTERN.test(text)) return setError("Enter a number of zero or more, with at most 2 decimals (e.g. 12.50).");
    setSaving(true);
    try {
      let out;
      try {
        out = await send(text, false);
      } catch (err) {
        if (err.status !== 409 || !err.data?.needsConfirm) throw err;
        const d = err.data;
        const sign = d.totalChange >= 0 ? "+" : "−";
        const ok = window.confirm(
          `${resource.name}: ${usd.format(d.before)} → ${usd.format(d.price)} per use.\n\n` +
          `This is a big change. It applies to past uses too: total spending changes by ${sign}${usd.format(Math.abs(d.totalChange))} ` +
          `across ${d.uses} use${d.uses === 1 ? "" : "s"}, and budgets are recalculated.\n\nSave it?`
        );
        if (!ok) {
          setSaving(false);
          return;
        }
        out = await send(text, true);
      }
      setEditing(false);
      onSaved?.(out.changed ? `Saved: ${out.name} now costs ${usd.format(out.price)} per use.` : `${out.name} already costs ${usd.format(out.price)}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <span className="budget__cell">
        {usd.format(resource.price)}{" "}
        <button className="link" onClick={start} aria-label={`Edit the cost of ${resource.name}`}>Edit</button>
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
        aria-label={`Cost per use of ${resource.name}`}
        onChange={(e) => { setValue(e.target.value.replace(/[^\d.]/g, "")); setError(""); }}
        onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
      />
      <button className="btn-accent" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      <button className="btn-ghost" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
      {error && <small className="budget__error" role="alert">{error}</small>}
    </form>
  );
}

const NAME_RULE = (v) => {
  const n = v.trim().replace(/\s+/g, " ");
  if (n.length < 2) return "Use at least 2 characters.";
  if (n.length > 100) return "Use 100 characters or fewer.";
  return "";
};

// Inline rename for one department or resource.
function NameCell({ kind, item, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(e) {
    e.preventDefault();
    const problem = NAME_RULE(value);
    if (problem) return setError(problem);
    if (value.trim().replace(/\s+/g, " ") === item.name) return setEditing(false);
    const what = kind === "department"
      ? "Its accounts, documents and budgets move to the new name"
      : "Its cost and past uses stay with it";
    if (!window.confirm(`Rename "${item.name}" to "${value.trim()}"?\n\n${what}. Uploads that say "${item.name}" will count as the new name.`)) return;
    setSaving(true);
    try {
      const out = await api.patch(`/api/admin/${kind}s/${item.id}`, { name: value });
      setEditing(false);
      onSaved?.(out.renamedFrom ? `Renamed "${out.renamedFrom}" to "${out.name}".` : "Saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  if (!editing) {
    return (
      <span className="budget__cell">
        <span>
          {item.name}
          {!item.active && <small className="users__muted"> (deactivated)</small>}
          {item.aliases?.length > 0 && <small className="users__muted" style={{ display: "block" }}>Also counts: {item.aliases.join(", ")}</small>}
        </span>
        <button className="link" onClick={() => { setValue(item.name); setError(""); setEditing(true); }} aria-label={`Rename ${item.name}`}>Rename</button>
      </span>
    );
  }
  return (
    <form className="budget__edit" onSubmit={save}>
      <input type="text" autoFocus value={value} maxLength={100} disabled={saving} aria-label={`New name for ${item.name}`} style={{ width: 200 }}
        onChange={(e) => { setValue(e.target.value); setError(""); }} onKeyDown={(e) => e.key === "Escape" && setEditing(false)} />
      <button className="btn-accent" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      <button className="btn-ghost" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
      {error && <small className="budget__error" role="alert">{error}</small>}
    </form>
  );
}

function ActiveButton({ kind, item, onSaved, onError }) {
  const [saving, setSaving] = useState(false);
  async function toggle() {
    const next = !item.active;
    const msg = next
      ? `Reactivate "${item.name}"? It will be offered in pick lists again.`
      : `Deactivate "${item.name}"?\n\nIt will no longer be offered for sign-ups, uploads or manual entries${kind === "department" ? ", and its people can't add new records" : ""}. Its past data still counts in every report.`;
    if (!window.confirm(msg)) return;
    setSaving(true);
    try {
      const out = await api.patch(`/api/admin/${kind}s/${item.id}`, { active: next });
      onSaved?.(`${out.name} ${out.active ? "reactivated" : "deactivated"}.`);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  }
  return <button className="btn-ghost" onClick={toggle} disabled={saving}>{saving ? "Saving…" : item.active ? "Deactivate" : "Reactivate"}</button>;
}

function AddForm({ kind, onSaved }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(e) {
    e.preventDefault();
    const problem = NAME_RULE(name);
    if (problem) return setError(problem);
    if (kind === "resource" && !COST_PATTERN.test(price.trim())) return setError("Enter the cost per use: zero or more, with at most 2 decimals.");
    setSaving(true);
    try {
      const out = await api.post(`/api/admin/${kind}s`, kind === "resource" ? { name, price: price.trim() } : { name });
      setName("");
      setPrice("");
      onSaved?.(`Added ${out.name}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="budget__edit" onSubmit={save} style={{ marginTop: 12 }}>
      <input type="text" placeholder={`New ${kind} name`} value={name} maxLength={100} disabled={saving} aria-label={`New ${kind} name`} style={{ width: 220 }}
        onChange={(e) => { setName(e.target.value); setError(""); }} />
      {kind === "resource" && (
        <>
          <span>$</span>
          <input type="text" inputMode="decimal" placeholder="0.00" value={price} disabled={saving} aria-label="Cost per use"
            onChange={(e) => { setPrice(e.target.value.replace(/[^\d.]/g, "")); setError(""); }} />
        </>
      )}
      <button className="btn-accent" type="submit" disabled={saving}>{saving ? "Saving…" : `Add ${kind}`}</button>
      {error && <small className="budget__error" role="alert">{error}</small>}
    </form>
  );
}

export function Departments({ data, onSaved, onError }) {
  return (
    <div className="card">
      <h3>Departments</h3>
      <p className="users__note">
        Renaming keeps the old name as an alias: uploads that use it still count under the department, and its
        accounts, documents and budgets move to the new name. Deactivating hides a department from sign-up, upload and
        manual-entry lists; its past data still counts. Every change is in the activity log.
      </p>
      <div className="table-wrap">
        <table className="budget__table">
          <thead><tr><th>Department</th><th>Uses so far</th><th>Status</th></tr></thead>
          <tbody>
            {data.departments.map((d) => (
              <tr key={d.id} className={d.active ? "" : "catalog__row--inactive"}>
                <td><NameCell kind="department" item={d} onSaved={onSaved} /></td>
                <td>{d.uses}</td>
                <td><ActiveButton kind="department" item={d} onSaved={onSaved} onError={onError} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AddForm kind="department" onSaved={onSaved} />
    </div>
  );
}

export function ResourceCosts({ data, onSaved, onError }) {
  return (
    <div className="card">
      <h3>Resources and costs</h3>
      <p className="users__note">
        The cost per use of each resource. Every use is charged this amount on the Finances, Reports, Budgeting and
        department pages and in CSV exports. A change also applies to past uses. Changes of 50% or more, or to or from
        $0, ask for a second confirmation. Renaming and deactivating work as for departments. Every change is recorded in
        the activity log.
      </p>
      <div className="table-wrap">
        <table className="budget__table">
          <thead><tr><th>Resource</th><th>Cost per use</th><th>Uses so far</th><th>Spent so far</th><th>Status</th></tr></thead>
          <tbody>
            {data.resources.map((r) => (
              <tr key={r.id} className={r.active ? "" : "catalog__row--inactive"}>
                <td><NameCell kind="resource" item={r} onSaved={onSaved} /></td>
                <td><CostCell resource={r} onSaved={onSaved} /></td>
                <td>{r.uses}</td>
                <td>{usd.format(r.uses * r.price)}</td>
                <td><ActiveButton kind="resource" item={r} onSaved={onSaved} onError={onError} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AddForm kind="resource" onSaved={onSaved} />
    </div>
  );
}

export default function CatalogPanel({ onToast }) {
  const { data, error, reload } = useCatalog();
  const [actionError, setActionError] = useState("");
  if (!data) return <div className="card"><p className="users__note">Loading…</p></div>;
  const saved = (msg) => { setActionError(""); onToast?.(msg); reload(); };
  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Catalog</h2>
          <button className="btn-ghost" onClick={reload}>Refresh</button>
        </div>
        {error && <p className="docs__warn">{error}</p>}
        {actionError && <p className="docs__warn" role="alert">{actionError}</p>}
        <p className="users__note">Departments and resources were first copied from <code>server/catalog.js</code>; they are managed here now.</p>
      </div>
      <Departments data={data} onSaved={saved} onError={setActionError} />
      <ResourceCosts data={data} onSaved={saved} onError={setActionError} />
    </div>
  );
}
