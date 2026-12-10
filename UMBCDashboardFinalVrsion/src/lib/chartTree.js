// Works out a chart as a plain tree of { tag, attrs, children }. Nothing here touches the page.
// Chart.jsx turns the tree into React elements (React escapes every string), so labels that came
// from a scanned PDF or a spreadsheet can never inject markup. Colours live in CSS (chart__* classes).
//
// Data shapes (what /api/tables/:id/series returns):
//   bar, hbar, line, area, pie, donut:  { labels: [...], series: [{ name, unit, values: [number|null] }] }
//   scatter:                            { xName, yName, xUnit, yUnit, points: [{ x, y, label }] }

export const KINDS = [
  { id: "bar", label: "Bars" },
  { id: "hbar", label: "Horizontal bars" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
  { id: "pie", label: "Pie" },
  { id: "donut", label: "Donut" },
  { id: "scatter", label: "Scatter" },
];
export const MAX_SERIES = 4;
const PALETTE = 8; // CSS defines chart__f0..7 (fills) and chart__k0..7 (lines)

const el = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat().filter((c) => c != null) });

// ---------- numbers ----------

function niceNum(range, round) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  const nf = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

// Round-number axis steps. keepZero: bars/areas must start at zero; scatter axes needn't.
export function niceTicks(lo, hi, target = 5, keepZero = true) {
  if (keepZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (lo === hi) {
    lo -= keepZero ? 0 : 1;
    hi += 1;
  }
  const step = niceNum(niceNum(hi - lo, false) / (target - 1), true);
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function formatValue(n, unit, short = false) {
  const body = (short ? compact : full).format(Math.abs(n));
  const sign = n < 0 ? "-" : "";
  if (unit === "%") return `${sign}${body}%`;
  return `${sign}${unit || ""}${body}`;
}

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const sharedUnit = (series) => (series.every((s) => s.unit === series[0].unit) ? series[0].unit : null);
const finite = (v) => v !== null && v !== undefined && Number.isFinite(v);
const f = (i) => `chart__f${i % PALETTE}`;
const k = (i) => `chart__k${i % PALETTE}`;

function legend(items, x0, y) {
  let x = x0;
  const out = [];
  for (const it of items) {
    const tag = it.si === undefined ? {} : { "data-legend": it.si };
    out.push(el("rect", { class: it.cls, x, y: y - 6, width: 12, height: 12, rx: 2, ...tag }));
    out.push(el("text", { class: "chart__legend", x: x + 18, y, dy: "0.32em", ...tag }, clip(it.name, 22)));
    x += 18 + Math.min(it.name.length, 22) * 6.8 + 24;
  }
  return out;
}

// ---------- bars, lines, areas ----------

function cartesian(kind, { labels, series }, { title, width, height }) {
  const n = labels.length;
  const nums = series.flatMap((s) => s.values).filter(finite);
  if (!n || !nums.length) return null;

  const s = series.length;
  const unit = sharedUnit(series);
  const rotate = n > 6;
  const m = { top: s > 1 ? 40 : 16, right: 16, bottom: rotate ? 84 : 44, left: 62 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const ticks = niceTicks(Math.min(...nums), Math.max(...nums));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const y = (v) => m.top + plotH * (1 - (v - lo) / (hi - lo));
  const band = plotW / n;
  const cx = (i) => m.left + band * (i + 0.5);
  const tip = (si, i) => el("title", {}, `${labels[i]}${s > 1 ? ` · ${series[si].name}` : ""}: ${formatValue(series[si].values[i], series[si].unit)}`);

  const grid = ticks.flatMap((t) => [
    el("line", { class: t === 0 ? "chart__zero" : "chart__grid", x1: m.left, x2: m.left + plotW, y1: y(t), y2: y(t) }),
    el("text", { class: "chart__tick", x: m.left - 8, y: y(t), dy: "0.32em" }, formatValue(t, unit, true)),
  ]);

  const marks = [];
  if (kind === "bar") {
    const group = Math.min(band * 0.78, s * 44);
    const bw = group / s;
    series.forEach((sr, si) =>
      sr.values.forEach((v, i) => {
        if (!finite(v)) return;
        marks.push(el("rect", { class: `chart__bar ${f(si)}`, "data-series": si, x: cx(i) - group / 2 + si * bw, y: Math.min(y(v), y(0)), width: Math.max(1, bw - (s > 1 ? 2 : 0)), height: Math.max(1, Math.abs(y(v) - y(0))) }, tip(si, i)));
      })
    );
  } else {
    series.forEach((sr, si) => {
      // a missing value breaks the line instead of being drawn as zero
      const runs = [];
      let cur = [];
      sr.values.forEach((v, i) => {
        if (finite(v)) cur.push(i);
        else if (cur.length) { runs.push(cur); cur = []; }
      });
      if (cur.length) runs.push(cur);
      for (const run of runs) {
        const pts = run.map((i) => `${cx(i).toFixed(1)},${y(sr.values[i]).toFixed(1)}`);
        if (kind === "area") {
          const base = y(0).toFixed(1);
          marks.push(el("polygon", { class: `chart__area chart__a${si % PALETTE}`, "data-series": si, points: `${cx(run[0]).toFixed(1)},${base} ${pts.join(" ")} ${cx(run[run.length - 1]).toFixed(1)},${base}` }));
        }
        if (run.length > 1) marks.push(el("polyline", { class: `chart__line ${k(si)}`, "data-series": si, points: pts.join(" ") }));
      }
      sr.values.forEach((v, i) => finite(v) && marks.push(el("circle", { class: `chart__dot ${si || s > 1 ? `chart__kf${si % PALETTE}` : ""}`.trim(), "data-series": si, cx: cx(i), cy: y(v), r: 4 }, tip(si, i))));
    });
  }

  const every = Math.max(1, Math.ceil(n / 24));
  const xl = labels.flatMap((text, i) => {
    if (i % every) return [];
    const ly = m.top + plotH + (rotate ? 12 : 20);
    return [el("text", { class: rotate ? "chart__xl chart__xl--rot" : "chart__xl", x: cx(i), y: ly, ...(rotate ? { transform: `rotate(-35 ${cx(i)} ${ly})` } : {}) }, clip(text, 16))];
  });

  const key = s > 1 ? legend(series.map((sr, si) => ({ name: sr.name, si, cls: kind === "bar" ? f(si) : `chart__kf${si % PALETTE}` })), m.left, 16) : [];
  return svg(width, height, title, ...grid, ...marks, ...xl, ...key);
}

function horizontal({ labels, series }, { title, width }) {
  const n = labels.length;
  const nums = series.flatMap((s) => s.values).filter(finite);
  if (!n || !nums.length) return null;

  const s = series.length;
  const unit = sharedUnit(series);
  const rowH = Math.max(26, s * 16 + 10);
  const m = { top: s > 1 ? 40 : 14, right: 28, bottom: 36, left: 138 };
  const height = m.top + n * rowH + m.bottom;
  const plotW = width - m.left - m.right;
  const ticks = niceTicks(Math.min(...nums), Math.max(...nums));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const x = (v) => m.left + plotW * ((v - lo) / (hi - lo));
  const bh = Math.min(22, (rowH - 8) / s);

  const grid = ticks.flatMap((t) => [
    el("line", { class: t === 0 ? "chart__zero" : "chart__grid", x1: x(t), x2: x(t), y1: m.top, y2: m.top + n * rowH }),
    el("text", { class: "chart__xl", x: x(t), y: m.top + n * rowH + 18 }, formatValue(t, unit, true)),
  ]);
  const marks = [];
  labels.forEach((text, i) => {
    const rowTop = m.top + i * rowH;
    marks.push(el("text", { class: "chart__tick", x: m.left - 8, y: rowTop + rowH / 2, dy: "0.32em" }, clip(text, 20)));
    series.forEach((sr, si) => {
      const v = sr.values[i];
      if (!finite(v)) return;
      const top = rowTop + (rowH - bh * s) / 2 + si * bh;
      marks.push(el("rect", { class: `chart__bar ${f(si)}`, "data-series": si, x: Math.min(x(v), x(0)), y: top, width: Math.max(1, Math.abs(x(v) - x(0))), height: Math.max(1, bh - (s > 1 ? 2 : 0)) }, el("title", {}, `${text}${s > 1 ? ` · ${sr.name}` : ""}: ${formatValue(v, sr.unit)}`)));
    });
  });
  const key = s > 1 ? legend(series.map((sr, si) => ({ name: sr.name, si, cls: f(si) })), m.left, 16) : [];
  return svg(width, height, title, ...grid, ...marks, ...key);
}

// ---------- pie and donut ----------

const MAX_SLICES = 10;
const polar = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
const pt = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;

// One value column, one slice per label. Zero and negative values can't be slices, so they're left
// out; beyond ten slices the smallest are combined into "Other".
export function pieSlices({ labels, series }) {
  const sr = series[0];
  let items = labels.map((label, i) => ({ label, value: sr.values[i] })).filter((d) => finite(d.value) && d.value > 0);
  items.sort((a, b) => b.value - a.value);
  if (items.length > MAX_SLICES) {
    const rest = items.slice(MAX_SLICES - 1);
    items = [...items.slice(0, MAX_SLICES - 1), { label: "Other", value: rest.reduce((n, d) => n + d.value, 0) }];
  }
  const total = items.reduce((n, d) => n + d.value, 0);
  return { items, total, unit: sr.unit, name: sr.name };
}

function pie(kind, data, { title, width, height }) {
  const { items, total, unit } = pieSlices(data);
  if (!items.length) return null;

  // the pie sizes itself to the space, leaving the rest for the legend (so it also works in a narrow card)
  const r = Math.min(130, height / 2 - 14, width * 0.23);
  const cx = r + 24, cy = height / 2, ri = kind === "donut" ? r * 0.58 : 0;
  const lx = cx + r + 28;
  const maxChars = Math.max(6, Math.min(24, Math.floor((width - 16 - 50 - (lx + 20)) / 6.6)));
  const marks = [];
  let a0 = -Math.PI / 2;
  items.forEach((d, i) => {
    const frac = d.value / total;
    const a1 = a0 + frac * Math.PI * 2;
    const tip = el("title", {}, `${d.label}: ${formatValue(d.value, unit)} (${(frac * 100).toFixed(1)}%)`);
    const cls = `chart__slice ${f(i)}`;
    if (frac > 0.9999) {
      // one slice = a whole circle (an SVG arc can't draw 360 degrees)
      const ring = `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0` + (ri ? ` M ${cx - ri} ${cy} a ${ri} ${ri} 0 1 0 ${2 * ri} 0 a ${ri} ${ri} 0 1 0 ${-2 * ri} 0` : "");
      marks.push(el("path", { class: `${cls} chart__slice--ring`, "data-slice": i, d: ring }, tip));
    } else {
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const d = ri
        ? `M ${pt(polar(cx, cy, r, a0))} A ${r} ${r} 0 ${large} 1 ${pt(polar(cx, cy, r, a1))} L ${pt(polar(cx, cy, ri, a1))} A ${ri} ${ri} 0 ${large} 0 ${pt(polar(cx, cy, ri, a0))} Z`
        : `M ${cx} ${cy} L ${pt(polar(cx, cy, r, a0))} A ${r} ${r} 0 ${large} 1 ${pt(polar(cx, cy, r, a1))} Z`;
      marks.push(el("path", { class: cls, "data-slice": i, d }, tip));
    }
    a0 = a1;
  });
  if (ri) {
    marks.push(el("text", { class: "chart__center", x: cx, y: cy - 4 }, formatValue(total, unit, true)));
    marks.push(el("text", { class: "chart__center-sub", x: cx, y: cy + 16 }, "total"));
  }

  const rowH = Math.min(26, (height - 28) / items.length);
  const key = items.flatMap((d, i) => {
    const y = 24 + i * rowH + rowH / 2;
    return [
      el("rect", { class: f(i), x: lx, y: y - 6, width: 12, height: 12, rx: 2, "data-slice-key": i }),
      el("text", { class: "chart__legend", x: lx + 20, y, dy: "0.32em", "data-slice-key": i }, clip(d.label, maxChars)),
      el("text", { class: "chart__legend chart__legend--num", x: width - 16, y, dy: "0.32em", "data-slice-key": i }, `${((d.value / total) * 100).toFixed(1)}%`),
    ];
  });
  return svg(width, height, title, ...marks, ...key);
}

// ---------- scatter ----------

function scatter({ points, xName, yName, xUnit, yUnit }, { title, width, height }) {
  if (!points.length) return null;
  const m = { top: 28, right: 20, bottom: 52, left: 62 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xt = niceTicks(Math.min(...xs), Math.max(...xs), 6, false);
  const yt = niceTicks(Math.min(...ys), Math.max(...ys), 5, false);
  const x = (v) => m.left + plotW * ((v - xt[0]) / (xt[xt.length - 1] - xt[0]));
  const y = (v) => m.top + plotH * (1 - (v - yt[0]) / (yt[yt.length - 1] - yt[0]));

  const grid = [
    ...yt.flatMap((t) => [
      el("line", { class: "chart__grid", x1: m.left, x2: m.left + plotW, y1: y(t), y2: y(t) }),
      el("text", { class: "chart__tick", x: m.left - 8, y: y(t), dy: "0.32em" }, formatValue(t, yUnit, true)),
    ]),
    ...xt.flatMap((t) => [
      el("line", { class: "chart__grid chart__grid--v", x1: x(t), x2: x(t), y1: m.top, y2: m.top + plotH }),
      el("text", { class: "chart__xl", x: x(t), y: m.top + plotH + 18 }, formatValue(t, xUnit, true)),
    ]),
  ];
  const dots = points.map((p) =>
    el("circle", { class: "chart__dot", cx: x(p.x), cy: y(p.y), r: 5 }, el("title", {}, `${p.label ? p.label + ": " : ""}${xName} ${formatValue(p.x, xUnit)}, ${yName} ${formatValue(p.y, yUnit)}`))
  );
  return svg(width, height, title, ...grid, ...dots,
    el("text", { class: "chart__axis-title chart__axis-title--x", x: m.left + plotW / 2, y: height - 10 }, xName),
    el("text", { class: "chart__axis-title", x: m.left, y: 14 }, yName));
}

// ---------- entry point ----------

const svg = (width, height, title, ...kids) =>
  el("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title }, el("title", {}, title), ...kids);

// -> a tree, or null when there's nothing drawable (all values missing, no positive pie slices, ...)
export function buildChart(data, { kind = data.kind || "bar", title = "Chart", width = 680, height = 320 } = {}) {
  const o = { title, width, height };
  // Data that doesn't fit the chart type (e.g. a moment after switching type) draws nothing instead of crashing.
  if (kind === "scatter") return Array.isArray(data?.points) ? scatter(data, o) : null;
  if (!Array.isArray(data?.labels) || !Array.isArray(data?.series) || data.series.length === 0) return null;
  if (kind === "hbar") return horizontal(data, o);
  if (kind === "pie" || kind === "donut") return pie(kind, data, o);
  return cartesian(kind === "line" || kind === "area" ? kind : "bar", data, o);
}
