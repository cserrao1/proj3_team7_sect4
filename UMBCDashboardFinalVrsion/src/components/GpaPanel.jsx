import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../AuthContext";
import Chart from "./Chart";

// Each student's GPA is a random value (2.00 to 4.00) the server gives them once, when they are first saved.
const BANDS = [
  { name: "Below 2.50", test: (g) => g < 2.5 },
  { name: "2.50 to 2.99", test: (g) => g >= 2.5 && g < 3 },
  { name: "3.00 to 3.49", test: (g) => g >= 3 && g < 3.5 },
  { name: "3.50 to 4.00", test: (g) => g >= 3.5 },
];

export default function GpaPanel() {
  const { seesStudents } = useAuth(); // admins and department heads only
  const [students, setStudents] = useState(null); // null = loading
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("high");

  useEffect(() => {
    api
      .get("/api/students")
      .then((r) => setStudents(r.students.filter((s) => s.gpa != null)))
      .catch((e) => {
        setError(e.message);
        setStudents([]);
      });
  }, []);

  const stats = useMemo(() => {
    if (!students || students.length === 0) return null;
    const gpas = students.map((s) => s.gpa);
    return {
      average: gpas.reduce((a, b) => a + b, 0) / gpas.length,
      highest: Math.max(...gpas),
      lowest: Math.min(...gpas),
      counts: BANDS.map((b) => gpas.filter(b.test).length),
    };
  }, [students]);

  const shown = useMemo(() => {
    if (!students) return [];
    const term = seesStudents ? search.trim().toLowerCase() : "";
    const list = term ? students.filter((s) => s.name.toLowerCase().includes(term) || s.code.includes(term)) : [...students];
    const by = {
      high: (a, b) => b.gpa - a.gpa || a.name.localeCompare(b.name),
      low: (a, b) => a.gpa - b.gpa || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code),
    }[sort];
    return list.sort(by);
  }, [students, search, sort]);

  return (
    <div className="panel">
      <div className="card">
        <div className="card__head">
          <h2>Student GPA</h2>
          <span className="pill pill--shipped">{students ? students.length : "…"} students</span>
        </div>
        <p className="users__note">
          These GPAs are randomly generated sample values, not real grades. Each new student is given one random GPA between
          2.00 and 4.00 the first time they are saved, and it stays the same after that. Nobody types a GPA in.
        </p>
        {error && <p className="docs__warn">{error}</p>}
        {stats && (
          <div className="reports__stats">
            <div><strong>{stats.average.toFixed(2)}</strong><span>average GPA</span></div>
            <div><strong>{stats.highest.toFixed(2)}</strong><span>highest</span></div>
            <div><strong>{stats.lowest.toFixed(2)}</strong><span>lowest</span></div>
            <div><strong>{students.length}</strong><span>students</span></div>
          </div>
        )}
      </div>

      {stats && (
        <div className="card">
          <h3>How many students in each GPA range</h3>
          <div className="chart">
            <Chart
              kind="bar"
              data={{ labels: BANDS.map((b) => b.name), series: [{ name: "Students", unit: null, values: stats.counts }] }}
              title="Students by GPA range"
              width={680}
              height={260}
            />
          </div>
        </div>
      )}

      <div className="card">
        <h3>Every student's GPA</h3>
        <div className="docs__bar">
          <label className="docs__scan">
            Search{" "}
            {seesStudents && <input type="text" value={search} placeholder="Name or code" onChange={(e) => setSearch(e.target.value)} />}
          </label>
          <label className="docs__scan">
            Sort{" "}
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="high">GPA, high to low</option>
              <option value="low">GPA, low to high</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Student name</th><th>Code</th><th>GPA</th></tr></thead>
            <tbody>
              {students === null && <tr><td colSpan="3" className="none">Loading…</td></tr>}
              {shown.map((s) => (
                <tr key={s.id}><td>{seesStudents ? s.name : "[Redacted]"}</td><td>{seesStudents ? s.code : "[Redacted]"}</td><td>{s.gpa.toFixed(2)}</td></tr>
              ))}
              {students && shown.length === 0 && (
                <tr><td colSpan="3" className="none">
                  {students.length === 0 ? "No students yet. Upload a document with student names and codes to add some." : "No students match that search."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
