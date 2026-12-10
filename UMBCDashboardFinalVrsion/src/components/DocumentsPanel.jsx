import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth, canSeeStudentIdentity } from "../AuthContext";
import ManualEntry from "./ManualEntry";
import { ACCEPT, processFile } from "../lib/processFile";
import { api } from "../lib/api";
import { extractStudents } from "../lib/students";
import DocumentViewer from "./DocumentViewer";

const TYPE_LABEL = { pdf: "PDF", csv: "CSV", xlsx: "Excel", json: "JSON", manual: "By hand" };

export default function DocumentsPanel({ onToast, initialOpenId = null }) {
  const { can, role, profile } = useAuth(); // `user` is only the display name; role and department live here
  const hideStudents = !canSeeStudentIdentity(role); // file names, student names and codes
  const [departments, setDepartments] = useState([]);
  const [uploadDept, setUploadDept] = useState(profile?.department || "");
  const canUpload = can("upload"); // add documents
  const canEdit = can("edit"); // delete documents
  const canView = can("view"); // see the list of documents (department workers can only upload)

  const [docs, setDocs] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState("");
  const [openId, setOpenId] = useState(initialOpenId);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [errors, setErrors] = useState([]);
  const [drag, setDrag] = useState(false);
  const [studentName, setStudentName] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [studentError, setStudentError] = useState("");
  const inputRef = useRef(null);

  const refresh = useCallback(async () => {
    if (!canView) return setDocs([]); // this role can't see documents, so there is nothing to load
    try {
      setDocs((await api.get("/api/documents")).documents);
      setLoadError("");
    } catch (e) {
      setLoadError(e.message);
      setDocs((d) => d ?? []);
    }
  }, [canView]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useEffect(() => {
    api.get("/api/catalog").then((r) => setDepartments(r.departments || [])).catch(() => setDepartments([]));
  }, []);

  async function handleFiles(fileList) {
    const files = [...fileList];
    if (!canUpload || busy || files.length === 0) return;

    // Every upload belongs to a department (an admin has none of their own, so they pick one).
    if (!uploadDept) return setStudentError("Choose which department this upload belongs to.");

    // The typed name + code are optional (a file can list its own students), but both or neither.
    const name = studentName.trim();
    if (name || studentCode) {
      if (!name) return setStudentError("Enter the student's name, or clear the code.");
      if (!/^[A-Z]{2}\d{4}$/.test(studentCode)) return setStudentError("The student's code must be 2 letters followed by 4 numbers (e.g. AB1234), or clear the name.");
    }
    setStudentError("");

    setBusy(true);
    setErrors([]);
    const failed = [];

    for (const file of files) {
      try {
        setProgress(`${file.name}: starting…`);
        const result = await processFile(file, { onProgress: (m) => setProgress(`${file.name}: ${m}`) });

        // Students listed inside the file (name + code columns), plus the one typed above if any.
        const found = extractStudents(result.tables);
        if (!name && found.students.length === 0) {
          throw new Error(
            "No student found. Type a student name and code above, or add 'Student name' and 'Code' columns to the file."
          );
        }
        const warnings = [...result.warnings, ...found.warnings];

        setProgress(`${file.name}: saving to the database…`);
        const res = await api.post("/api/documents", {
          name: file.name,
          type: result.type,
          department: uploadDept,
          studentName: name,
          studentCode,
          students: found.students,
          size: file.size,
          warnings,
          tables: result.tables.map(({ title, columns, rows, warnings }) => ({ title, columns, rows, warnings })),
          raw: result.raw.map(({ label, text, ms }) => ({ label, text, ms: ms || 0 })),
        });
        const n = res?.newStudents || 0;
        onToast(n ? `${file.name} added · ${n} new student${n === 1 ? "" : "s"} saved` : `${file.name} added`);
        await refresh();
      } catch (e) {
        failed.push(`${file.name}: ${e.message || "Something went wrong."}`);
      }
    }

    setErrors(failed);
    setProgress("");
    setBusy(false);
  }

  async function handleDelete(doc) {
    if (!window.confirm(`Delete "${doc.name}"? This can't be undone.`)) return;
    try {
      await api.del(`/api/documents/${doc.id}`);
      onToast(`${doc.name} deleted`);
      await refresh();
    } catch (e) {
      onToast(e.message);
    }
  }

  if (openId) {
    return (
      <DocumentViewer
        docId={openId}
        onBack={() => {
          setOpenId(null);
          refresh();
        }}
        onToast={onToast}
      />
    );
  }

  return (
    <>
    {canUpload && <ManualEntry onToast={onToast} onSaved={refresh} />}
    <div className="card">
      <div className="card__head">
        <h2>{canView ? "Documents" : "Upload documents"}</h2>
        {canView && <span className="pill pill--shipped">{docs ? docs.length : "…"} total</span>}
      </div>

      {loadError && <p className="docs__warn">{loadError}</p>}
      {!canView && canUpload && (
        <p className="users__note">
          Your role can add documents and records but can't see any data, so what you add won't be listed here. A department
          head or admin can see it.
        </p>
      )}

      {canUpload ? (
        <>
          <div className="docs__bar">
            <label className="docs__scan">
              Department{" "}
              <select
                value={uploadDept}
                disabled={busy}
                onChange={(e) => { setUploadDept(e.target.value); setStudentError(""); }}
              >
                <option value="">Select department…</option>
                {uploadDept && !departments.includes(uploadDept) && <option value={uploadDept}>{uploadDept}</option>}
                {departments.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="docs__scan">
              Student name (optional){" "}
              <input
                type="text"
                value={studentName}
                disabled={busy}
                placeholder="Jane Doe"
                onChange={(e) => { setStudentName(e.target.value); setStudentError(""); }}
              />
            </label>
            <label className="docs__scan">
              Student code (e.g. AB1234){" "}
              <input
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                maxLength={6}
                value={studentCode}
                disabled={busy}
                placeholder="AB1234"
                onChange={(e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); const l = v.slice(0, 2).replace(/[^A-Z]/g, ""); const d = l.length === 2 ? v.slice(2).replace(/\D/g, "").slice(0, 4) : ""; setStudentCode(l + d); setStudentError(""); }}
              />
            </label>
          </div>
          {studentError && <p className="docs__warn">{studentError}</p>}
          <p className="users__note">
            Leave these blank if your file has columns for the student's name and student code (e.g. AB1234) (like "Student Name" and
            "Code", or "First Name", "Last Name" and "Student ID"): every student in the file is saved. If you fill them in,
            that student is added too.
          </p>

          <div
            className={`docs__drop ${drag ? "is-drag" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
          >
            <p>
              <strong>Drop files here</strong> or{" "}
              <button className="link" disabled={busy} onClick={() => inputRef.current?.click()}>browse</button>
            </p>
            <small>CSV or Excel (.xlsx) · up to 25 MB each</small>
            <input
              ref={inputRef}
              type="file"
              hidden
              multiple
              accept={ACCEPT}
              onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
            />
          </div>

          {busy && <p className="docs__progress" role="status">⏳ {progress}</p>}
          {errors.length > 0 && (
            <ul className="docs__errors" role="alert">
              {errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
        </>
      ) : (
        <p className="users__note">Your role can view, chart and download documents, but not upload or change them.</p>
      )}

      {canView && <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Name</th><th>Type</th><th>Student</th><th>Contents</th><th>Uploaded by</th><th>Date</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {docs === null && <tr><td colSpan="7" className="none">Loading…</td></tr>}
            {(docs || []).map((d) => (
              <tr key={d.id}>
                <td>
                  <button className="link docs__name" onClick={() => setOpenId(d.id)}>{hideStudents ? "[Redacted]" : d.name}</button>
                  {d.warnings.length > 0 && <span className="pill pill--pending" title={d.warnings.join("\n")}>check</span>}
                </td>
                <td><span className="pill pill--shipped">{TYPE_LABEL[d.type] || d.type}</span></td>
                <td>
                  {d.studentCount > 1
                    ? `${d.studentCount} students`
                    : d.studentName
                      ? `${hideStudents ? "[Redacted]" : d.studentName} (${hideStudents ? "[Redacted]" : d.studentCode})`
                      : <span className="users__muted">none</span>}
                </td>
                <td>{d.tableCount} table{d.tableCount === 1 ? "" : "s"} · {d.rowCount.toLocaleString()} rows</td>
                <td>{d.uploadedBy || <span className="users__muted">removed user</span>}</td>
                <td>{new Date(d.uploadedAt).toLocaleDateString()}</td>
                <td>
                  <button className="link" onClick={() => setOpenId(d.id)}>Open</button>
                  {canEdit && <> · <button className="link" onClick={() => handleDelete(d)}>Delete</button></>}
                </td>
              </tr>
            ))}
            {docs && docs.length === 0 && (
              <tr><td colSpan="7" className="none">
                No documents yet.{canUpload ? " Drop a file above to get started." : " Ask a department head, department worker or admin to upload one."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>}
    </div>
    </>
  );
}
