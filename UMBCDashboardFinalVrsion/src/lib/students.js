// Finds students inside the tables of an uploaded file. A table counts if it has a column for the
// student's name (or first + last name) and a column for the student code (2 letters + 4 numbers, e.g. AB1234). Header spelling doesn't
// matter much: "Student Name", "student_name" and "NAME" all match.

const squash = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const NAME = ["studentname", "studentfullname", "fullname", "name", "student"];
const FIRST = ["firstname", "studentfirstname", "givenname", "first", "studentfirst"];
const LAST = ["lastname", "studentlastname", "surname", "familyname", "last", "studentlast"];
const CODE = ["studentcode", "code", "studentid", "id", "idcode", "uniquecode", "uniqueid", "5digitcode", "fivedigitcode", "studentnumber"];

// Index of the first column whose header matches, trying the names in order of preference.
function findColumn(headers, wanted, skip = -1) {
  for (const w of wanted) {
    const i = headers.findIndex((h, idx) => idx !== skip && h === w);
    if (i >= 0) return i;
  }
  return -1;
}

const cleanName = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

// tables: [{ title, columns: [names], rows: [[text]] }]
// -> { students: [{ name, code }], warnings: [text] }
export function extractStudents(tables) {
  const students = [];
  const seen = new Set();
  const warnings = [];

  for (const table of tables) {
    const headers = table.columns.map(squash);
    const codeCol = findColumn(headers, CODE);
    if (codeCol < 0) continue;

    let nameOf = null;
    const nameCol = findColumn(headers, NAME, codeCol);
    if (nameCol >= 0) {
      nameOf = (row) => cleanName(row[nameCol]);
    } else {
      const first = findColumn(headers, FIRST, codeCol);
      const last = findColumn(headers, LAST, codeCol);
      if (first >= 0 && last >= 0) nameOf = (row) => cleanName(`${row[first] ?? ""} ${row[last] ?? ""}`);
    }
    if (!nameOf) continue;

    const bad = [];
    table.rows.forEach((row, i) => {
      const name = nameOf(row);
      const code = String(row[codeCol] ?? "").trim().toUpperCase();
      if (!name && !code) return; // empty line, nothing to report
      if (!name || !/^[A-Z]{2}\d{4}$/.test(code)) {
        bad.push(`row ${i + 1} (${name || "no name"}, ${code || "no code"})`);
        return;
      }
      const key = `${name.toLowerCase()}|${code}`;
      if (seen.has(key)) return;
      seen.add(key);
      students.push({ name, code });
    });

    if (bad.length) {
      const shown = bad.slice(0, 3).join("; ");
      warnings.push(
        `${table.title}: ${bad.length} row${bad.length === 1 ? " was" : "s were"} skipped because the student name was blank ` +
          `or the code wasn't 2 letters followed by 4 numbers (e.g. AB1234), e.g. ${shown}${bad.length > 3 ? "…" : ""}.`
      );
    }
  }
  return { students, warnings };
}
