import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { KINDS, MAX_SERIES } from "../lib/chartTree";
import Chart from "./Chart";

const MAX_POINTS = 60;

// Pick a chart type and columns for one table and draw it. The numbers come straight from the
// database, where they were stored as real numbers and dates (and can be summed or averaged there).
export default function ChartPanel({ table, stamp, onToast }) {
  const types = table.columnTypes;
  const numeric = types.map((c, i) => (c.type === "number" ? i : -1)).filter((i) => i >= 0);
  const firstLabel = Math.max(0, types.findIndex((c) => c.type !== "number"));

  const [kind, setKind] = useState("bar");
  const [x, setX] = useState(firstLabel);
  const [ys, setYs] = useState(numeric.length ? [numeric.find((i) => i !== firstLabel) ?? numeric[0]] : []);
  const [label, setLabel] = useState(-1); // scatter: which column names each dot (-1 = none)
  const [agg, setAgg] = useState("none");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const isScatter = kind === "scatter";
  const single = kind === "pie" || kind === "donut" || isScatter; // these use one value column

  useEffect(() => {
    if (!ys.length) return;
    let live = true;
    const q = new URLSearchParams({ kind, x, y: ys.join(","), agg: isScatter ? "none" : agg });
    if (isScatter && label >= 0) q.set("label", label);
    api
      .get(`/api/tables/${table.id}/series?${q}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError("");
      })
      .catch((e) => live && (setError(e.message), setData(null)));
    return () => {
      live = false;
    };
  }, [table.id, kind, x, ys, label, agg, stamp]);

  if (!ys.length) {
    return (
      <p className="users__note">
        No numeric columns were detected in this table, so there's nothing to chart. If numbers were read as
        text, fix them in the Data tab and they'll be picked up.
      </p>
    );
  }

  function changeKind(next) {
    if (next === "scatter") {
      const nx = numeric[0];
      setX(nx);
      setYs([numeric.find((i) => i !== nx) ?? nx]);
      setLabel(types.findIndex((c) => c.type !== "number"));
    } else if (kind === "scatter") {
      setX(firstLabel);
      setYs([numeric.find((i) => i !== firstLabel) ?? numeric[0]]);
    } else if (next === "pie" || next === "donut") {
      setYs((v) => v.slice(0, 1));
    }
    setKind(next);
  }

  function toggleY(i) {
    setYs((v) => (v.includes(i) ? (v.length > 1 ? v.filter((n) => n !== i) : v) : v.length < MAX_SERIES ? [...v, i] : v));
  }

  // Right after switching chart type the old data is still in state; it must never be drawn as the new type.
  const current = data && data.kind === kind ? data : null;

  const units = new Set(current && !isScatter ? current.series.map((sr) => sr.unit || "") : []);
  const unitsDiffer = units.size > 1;

  const caption = current
    ? isScatter
      ? `${current.yName} against ${current.xName}`
      : `${current.series.map((s) => s.name).join(", ")} by ${current.xName}${current.agg && current.agg !== "none" ? ` (${current.agg === "sum" ? "totals" : "averages"})` : ""}`
    : "";

  // A long list is cut down so the chart stays readable
  const shown = current && !isScatter && current.labels.length > MAX_POINTS
    ? { ...current, labels: current.labels.slice(0, MAX_POINTS), series: current.series.map((s) => ({ ...s, values: s.values.slice(0, MAX_POINTS) })) }
    : current;

  return (
    <div className="chart">
      <div className="docs__bar">
        <label className="docs__scan">
          Chart{" "}
          <select value={kind} onChange={(e) => changeKind(e.target.value)} aria-label="Chart type">
            {KINDS.map((k) => (
              <option key={k.id} value={k.id} disabled={k.id === "scatter" && numeric.length < 1}>{k.label}</option>
            ))}
          </select>
        </label>

        {isScatter ? (
          <>
            <label className="docs__scan">
              X axis{" "}
              <select value={x} onChange={(e) => setX(Number(e.target.value))} aria-label="X axis">
                {numeric.map((i) => <option key={i} value={i}>{table.columns[i]}</option>)}
              </select>
            </label>
            <label className="docs__scan">
              Y axis{" "}
              <select value={ys[0]} onChange={(e) => setYs([Number(e.target.value)])} aria-label="Y axis">
                {numeric.map((i) => <option key={i} value={i}>{table.columns[i]}</option>)}
              </select>
            </label>
            <label className="docs__scan">
              Name each dot by{" "}
              <select value={label} onChange={(e) => setLabel(Number(e.target.value))} aria-label="Dot labels">
                <option value={-1}>(nothing)</option>
                {table.columns.map((c, i) => <option key={i} value={i}>{c}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="docs__scan">
              Labels{" "}
              <select value={x} onChange={(e) => setX(Number(e.target.value))} aria-label="Labels column">
                {table.columns.map((c, i) => <option key={i} value={i}>{c}</option>)}
              </select>
            </label>
            {single ? (
              <label className="docs__scan">
                Values{" "}
                <select value={ys[0]} onChange={(e) => setYs([Number(e.target.value)])} aria-label="Values column">
                  {numeric.map((i) => <option key={i} value={i}>{table.columns[i]}</option>)}
                </select>
              </label>
            ) : (
              <fieldset className="docs__checks">
                <legend>Values (up to {MAX_SERIES})</legend>
                {numeric.map((i) => (
                  <label key={i}>
                    <input type="checkbox" checked={ys.includes(i)} onChange={() => toggleY(i)} /> {table.columns[i]}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="docs__scan">
              Repeated labels{" "}
              <select value={agg} onChange={(e) => setAgg(e.target.value)} aria-label="Repeated labels">
                <option value="none">Show each row</option>
                <option value="sum">Add them up</option>
                <option value="avg">Average them</option>
              </select>
            </label>
          </>
        )}
      </div>

      {error && <p className="docs__warn">{error}</p>}
      {!error && !current && <p className="users__note">Loading…</p>}
      {!error && shown && (
        <>
          <h3 className="chart__title">{caption}</h3>
          {unitsDiffer && (
            <p className="users__note">
              These columns use different units ({[...units].map((u) => u || "plain numbers").join(" vs ")}), so the
              smaller ones can look flat on one shared axis. Try charting them separately.
            </p>
          )}
          <Chart kind={kind} data={shown} title={caption} />
          {!isScatter && current.labels.length > MAX_POINTS && (
            <p className="users__note">Showing the first {MAX_POINTS} of {current.labels.length} labels.</p>
          )}
        </>
      )}

    </div>
  );
}
