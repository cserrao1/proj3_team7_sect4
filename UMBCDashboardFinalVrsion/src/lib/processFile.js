// Turns an uploaded file into { type, tables, raw, warnings }. Only two kinds of file are accepted:
//   CSV            -> read directly
//   Excel (.xlsx)  -> one table per sheet
// SheetJS is only downloaded when an Excel file actually needs it.

import { buildTable, parseCSV } from "./tableUtils";

export const ACCEPT = ".csv,.xlsx";
export const NOT_SUPPORTED = "This file type isn't supported. Upload a CSV or Excel (.xlsx) file.";

const MAX_BYTES = 25 * 1024 * 1024;
const RAW_CAP = 200_000; // keep the stored raw text reasonable
const MAX_ROWS = 20_000; // per table; the server has the same limits
const MAX_COLS = 200;

const KINDS = { csv: "csv", xlsx: "xlsx" };

export const fileKind = (name) => KINDS[(name.split(".").pop() || "").toLowerCase()] || null;

const cap = (text) =>
  text.length > RAW_CAP ? text.slice(0, RAW_CAP) + "\n\n[... cut off here to save space ...]" : text;

// Excel often saves CSV as Windows-1252 rather than UTF-8; reading that as UTF-8 garbles accents.
function decodeText(buffer) {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), note: null };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(buffer),
      note: "This file wasn't UTF-8, so it was read as Windows-1252. Check accented letters look right.",
    };
  }
}

// Very long tables are trimmed (with a note) instead of being rejected.
function clampTable(table) {
  const out = { ...table, warnings: [...table.warnings] };
  if (out.columns.length > MAX_COLS) {
    out.warnings.push(`Only the first ${MAX_COLS} of ${out.columns.length} columns were kept.`);
    out.columns = out.columns.slice(0, MAX_COLS);
    out.rows = out.rows.map((r) => r.slice(0, MAX_COLS));
  }
  if (out.rows.length > MAX_ROWS) {
    out.warnings.push(`Only the first ${MAX_ROWS.toLocaleString("en-US")} of ${out.rows.length.toLocaleString("en-US")} rows were kept.`);
    out.rows = out.rows.slice(0, MAX_ROWS);
  }
  return out;
}

export async function processFile(file, { onProgress = () => {} } = {}) {
  const type = fileKind(file.name);
  if (!type) throw new Error(NOT_SUPPORTED);
  if (file.size === 0) throw new Error("This file is empty.");
  if (file.size > MAX_BYTES) throw new Error("This file is larger than 25 MB.");

  // ---------- CSV ----------
  if (type === "csv") {
    onProgress("Reading…");
    const { text, note } = decodeText(await file.arrayBuffer());
    const { rows, unclosedQuote } = parseCSV(text);
    const table = buildTable(rows, { title: file.name, header: "auto" });
    if (table.columns.length === 0) throw new Error("No data found in this file.");
    const warnings = [];
    if (note) warnings.push(note);
    if (unclosedQuote) warnings.push("A quote was never closed, so the end of the file may be merged into one cell.");
    return { type, tables: [clampTable(table)], raw: [{ label: "File contents", text: cap(text), ms: 0 }], warnings };
  }

  // ---------- Excel: one table per sheet ----------
  if (type === "xlsx") {
    onProgress("Reading spreadsheet…");
    let wb, XLSX;
    try {
      const mod = await import("xlsx");
      XLSX = mod.read ? mod : mod.default;
      wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    } catch {
      throw new Error("This spreadsheet couldn't be opened. It may be damaged or password-protected.");
    }
    const tables = [];
    const raw = [];
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      // raw:false = the text as Excel shows it ("$1,299.50", "3/5/2024"), which the server then types
      const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false, blankrows: false });
      const table = buildTable(matrix, { title: wb.SheetNames.length > 1 ? name : file.name, header: "auto" });
      if (table.columns.length === 0) continue; // skip empty sheets
      tables.push(clampTable(table));
      raw.push({ label: `Sheet: ${name}`, text: cap(XLSX.utils.sheet_to_csv(ws)), ms: 0 });
    }
    if (tables.length === 0) throw new Error("No data found in this spreadsheet.");
    return { type, tables, raw, warnings: [] };
  }

  throw new Error(NOT_SUPPORTED);
}
