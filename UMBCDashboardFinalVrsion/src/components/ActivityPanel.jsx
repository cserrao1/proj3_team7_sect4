import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

// Admin-only: the latest 200 entries of the activity log, with a search box (searched on the server).
export default function ActivityPanel() {
  const [entries, setEntries] = useState(null); // null = loading
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");

  const load = useCallback(() => {
    setError("");
    api
      .get(`/api/audit${applied ? `?q=${encodeURIComponent(applied)}` : ""}`)
      .then((r) => setEntries(r.entries))
      .catch((e) => {
        setError(e.message);
        setEntries([]);
      });
  }, [applied]);
  useEffect(load, [load]);

  function submit(e) {
    e.preventDefault();
    setEntries(null);
    setApplied(search.trim());
  }

  return (
    <div className="card">
      <div className="card__head">
        <h2>Activity</h2>
        <button className="btn-ghost" onClick={load}>Refresh</button>
      </div>
      <p className="users__note">
        The latest 200 actions: uploads, document deletes and edits, role and department changes, head approvals and
        declines, emails confirmed by an admin, password resets, budget changes, resource cost changes, and departments or resources added, renamed,
        deactivated or reactivated. Passwords are never recorded.
      </p>
      <form className="activity__search" onSubmit={submit} role="search">
        <input
          type="search"
          value={search}
          placeholder="Search by person, action or detail"
          aria-label="Search the activity log"
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="btn-accent" type="submit">Search</button>
        {applied && <button className="btn-ghost" type="button" onClick={() => { setSearch(""); setEntries(null); setApplied(""); }}>Clear</button>}
      </form>
      {error && <p className="docs__warn">{error}</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {entries === null && <tr><td colSpan="4" className="none">Loading…</td></tr>}
            {entries && entries.length === 0 && (
              <tr><td colSpan="4" className="none">{applied ? `Nothing matches "${applied}".` : "Nothing has been recorded yet."}</td></tr>
            )}
            {(entries || []).map((e) => (
              <tr key={e.id}>
                <td className="activity__when">{e.at ? new Date(e.at).toLocaleString() : "—"}</td>
                <td>{e.user}</td>
                <td><span className="pill pill--shipped">{e.action}</span></td>
                <td className="activity__detail">{e.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries && entries.length === 200 && <p className="users__note">Showing the latest 200. Search to find older entries.</p>}
    </div>
  );
}
