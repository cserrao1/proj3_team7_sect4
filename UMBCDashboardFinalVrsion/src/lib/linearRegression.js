export function fitLinearRegression(series = []) {
const points = series
.map((item, idx) => ({
x: idx,
y: Number(item?.value ?? item?.y ?? item),
label: item?.label ?? `T${idx + 1}`,
}))
.filter((pt) => Number.isFinite(pt.y));

const n = points.length;
if (n === 0) {
return {
slope: 0,
intercept: 0,
r2: 0,
predict: () => 0,
};
}

if (n === 1) {
const y0 = points[0].y;
return {
slope: 0,
intercept: y0,
r2: 1,
predict: () => y0,
};
}

let sumX = 0;
let sumY = 0;
let sumXY = 0;
let sumXX = 0;

for (const { x, y } of points) {
sumX += x;
sumY += y;
sumXY += x * y;
sumXX += x * x;
}

const denom = n * sumXX - sumX * sumX;
const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
const intercept = (sumY - slope * sumX) / n;

const meanY = sumY / n;
let ssTot = 0;
let ssRes = 0;
for (const { x, y } of points) {
const yHat = intercept + slope * x;
ssTot += (y - meanY) ** 2;
ssRes += (y - yHat) ** 2;
}
const r2 = ssTot === 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);

return {
slope,
intercept,
r2,
predict: (xIndex) => intercept + slope * xIndex,
};
}

// Labels for the next `count` periods after the history's labels, as real calendar dates:
// months ("2026-11") continue month by month; days ("2026-11-28") continue at the history's
// average spacing (at least one day). Anything else falls back to "Future +N".
export function futureLabels(labels = [], count = 6) {
  const pad = (n) => String(n).padStart(2, "0");
  const last = labels[labels.length - 1];
  if (labels.length && labels.every((l) => /^\d{4}-\d{2}$/.test(l))) {
    const [y, m] = last.split("-").map(Number);
    return Array.from({ length: count }, (_, i) => {
      const d = new Date(Date.UTC(y, m - 1 + i + 1, 1));
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
    });
  }
  if (labels.length && labels.every((l) => /^\d{4}-\d{2}-\d{2}$/.test(l))) {
    const day = (l) => Date.UTC(...l.split("-").map((v, i) => Number(v) - (i === 1 ? 1 : 0)));
    const spanDays = labels.length > 1 ? (day(last) - day(labels[0])) / 86400000 / (labels.length - 1) : 1;
    const step = Math.max(1, Math.round(spanDays));
    return Array.from({ length: count }, (_, i) => {
      const d = new Date(day(last) + (i + 1) * step * 86400000);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    });
  }
  return Array.from({ length: count }, (_, i) => `Future +${i + 1}`);
}

export function buildForecastData(
history = [],
horizon = 6,
{ clampNonNegative = true } = {}
) {
const normalizedHistory = history.map((item, idx) => ({
index: idx,
label: item?.label ?? `Period ${idx + 1}`,
actual: Number(item?.value ?? item?.y ?? item ?? 0),
forecast: null,
isForecast: false,
}));

const { slope, intercept, r2, predict } = fitLinearRegression(
normalizedHistory.map((d) => ({ value: d.actual, label: d.label }))
);

const historyWithTrend = normalizedHistory.map((d) => ({
...d,
trend: Number(
(clampNonNegative ? Math.max(0, predict(d.index)) : predict(d.index)).toFixed(2)
),
}));

const nextLabels = futureLabels(normalizedHistory.map((d) => d.label), Math.max(1, Number(horizon) || 6));
const future = Array.from({ length: Math.max(1, Number(horizon) || 6) }, (_, i) => {
const x = normalizedHistory.length + i;
const raw = predict(x);
const val = Number((clampNonNegative ? Math.max(0, raw) : raw).toFixed(2));
return {
index: x,
label: nextLabels[i],
actual: null,
trend: val,
forecast: val,
isForecast: true,
};
});

return {
slope: Number(slope.toFixed(2)),
intercept: Number(intercept.toFixed(2)),
r2: Number(r2.toFixed(3)),
points: [...historyWithTrend, ...future],
};
}
