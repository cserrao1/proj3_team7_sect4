import React, { useMemo, useState } from "react";
import { buildForecastData } from "../lib/linearRegression";

export default function AdminForecastChart({
data = [],
title = "Big-Picture Forecast (Linear Regression)",
defaultHorizon = 6,
}) {
const [horizon, setHorizon] = useState(defaultHorizon);

const { slope, r2, points } = useMemo(
() => buildForecastData(data, horizon, { clampNonNegative: true }),
[data, horizon]
);

if (!Array.isArray(data) || data.length < 2) {
return (
<section className="card forecast-card">
<div className="forecast-card__header">
<h3>{title}</h3>
</div>
<p className="forecast-card__empty">
Add at least 2 historical data points to compute a linear regression forecast.
</p>
</section>
);
}

const width = 720;
const height = 280;
const pad = { top: 24, right: 24, bottom: 42, left: 52 };
const plotW = width - pad.left - pad.right;
const plotH = height - pad.top - pad.bottom;

const allValues = points.flatMap((p) =>
[p.actual, p.trend, p.forecast].filter((v) => typeof v === "number" && Number.isFinite(v))
);
const minVal = Math.min(0, ...allValues);
const maxVal = Math.max(1, ...allValues);
const spanY = maxVal - minVal || 1;

const toX = (idx) => {
if (points.length <= 1) return pad.left;
return pad.left + (idx / (points.length - 1)) * plotW;
};

const toY = (val) => pad.top + plotH - ((val - minVal) / spanY) * plotH;

const actualPoints = points.filter((p) => typeof p.actual === "number");
const forecastPoints = points.filter((p) => typeof p.forecast === "number");
const lastActual = actualPoints[actualPoints.length - 1];

const actualPath = actualPoints
.map((p, i) => `${i === 0 ? "M" : "L"} ${toX(p.index).toFixed(1)} ${toY(p.actual).toFixed(1)}`)
.join(" ");

const trendPath = points
.map((p, i) => `${i === 0 ? "M" : "L"} ${toX(p.index).toFixed(1)} ${toY(p.trend).toFixed(1)}`)
.join(" ");

const forecastBridge = lastActual && forecastPoints.length > 0
? [{ index: lastActual.index, y: lastActual.actual }, ...forecastPoints.map((p) => ({ index: p.index, y: p.forecast }))]
.map((p, i) => `${i === 0 ? "M" : "L"} ${toX(p.index).toFixed(1)} ${toY(p.y).toFixed(1)}`)
.join(" ")
: "";

const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
const val = minVal + t * spanY;
return { val: Math.round(val), y: toY(val) };
});

return (
<section className="card forecast-card">
<div className="forecast-card__header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
<div>
<h3 style={{ margin: 0 }}>{title}</h3>
<small style={{ opacity: 0.8 }}>
Estimate only: a straight-line trend through the running total so far, not a prediction of real use.
{" "}Slope: {slope >= 0 ? `+${slope}` : slope} / period · R²: {r2}
</small>
</div>

<label style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
<span>Horizon:</span>
<select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
<option value={3}>next 3 periods</option>
<option value={6}>next 6 periods</option>
<option value={12}>next 12 periods</option>
</select>
</label>
</div>

<div style={{ display: "flex", gap: "16px", fontSize: "0.85rem", marginTop: "8px", marginBottom: "8px", flexWrap: "wrap" }}>
<span><span style={{ color: "#2563eb" }}>●</span> Actual</span>
<span>-- Regression trend</span>
<span><span style={{ color: "#d97706" }}>●</span> Forecast (estimate)</span>
</div>

<svg
viewBox={`0 0 ${width} ${height}`}
style={{ width: "100%", height: "auto", display: "block" }}
role="img"
aria-label={title}
>
{yTicks.map((tick, i) => (
<g key={i}>
<line
x1={pad.left}
y1={tick.y}
x2={width - pad.right}
y2={tick.y}
stroke="currentColor"
strokeOpacity="0.12"
/>
<text
x={pad.left - 8}
y={tick.y + 4}
textAnchor="end"
fontSize="11"
fill="currentColor"
opacity="0.75"
>
{tick.val}
</text>
</g>
))}

{lastActual && (
<line
x1={toX(lastActual.index)}
y1={pad.top}
x2={toX(lastActual.index)}
y2={height - pad.bottom}
stroke="currentColor"
strokeOpacity="0.25"
strokeDasharray="4 4"
/>
)}

<path
d={trendPath}
fill="none"
stroke="currentColor"
strokeWidth="2"
strokeDasharray="5 5"
opacity="0.65"
/>

{forecastBridge && (
<path
d={forecastBridge}
fill="none"
stroke="#d97706"
strokeWidth="2.5"
strokeDasharray="6 3"
/>
)}

<path
d={actualPath}
fill="none"
stroke="#2563eb"
strokeWidth="2.5"
/>

{actualPoints.map((p) => (
<circle
key={`a-${p.index}`}
cx={toX(p.index)}
cy={toY(p.actual)}
r="4"
fill="#2563eb"
>
<title>{`${p.label}: ${p.actual}`}</title>
</circle>
))}

{forecastPoints.map((p) => (
<circle
key={`f-${p.index}`}
cx={toX(p.index)}
cy={toY(p.forecast)}
r="4.5"
fill="#d97706"
>
<title>{`${p.label} (estimate): ${p.forecast}`}</title>
</circle>
))}

{points.map((p, idx) => {
const step = Math.max(1, Math.ceil(points.length / 8));
const lastIdx = points.length - 1;
if (!(idx === lastIdx || (idx % step === 0 && lastIdx - idx >= Math.ceil(step / 2)))) return null;
return (
<text
key={`lbl-${p.index}`}
x={toX(p.index)}
y={height - 12}
textAnchor="middle"
fontSize="10"
fill="currentColor"
opacity="0.75"
>
{p.label}
</text>
);
})}
</svg>
</section>
);
}
