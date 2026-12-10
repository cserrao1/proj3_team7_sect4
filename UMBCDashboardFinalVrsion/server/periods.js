// Budget and comparison periods. Plain functions on 'YYYY-MM-DD' text (no time zones), shared by the API,
// the browser (Budgeting page, Dashboard, Reports) and the tests, so every part agrees on the rules.
//
// The academic year runs July 1 to June 30, and its quarters follow it:
//   Q1 = Jul–Sep, Q2 = Oct–Dec, Q3 = Jan–Mar, Q4 = Apr–Jun.
// Period codes (what is stored in department_budgets.period):
//   month    2026-11        (November 2026)
//   quarter  AY2026-27-Q2   (Oct–Dec 2026)
//   year     AY2026-27      (Jul 1 2026 – Jun 30 2027)
//   week     W2026-11-30    (the Monday a week starts on; comparisons only, never a budget)

export const BUDGET_TYPES = ["month", "quarter", "year"];
export const TYPE_LABELS = { week: "Week", month: "Month", quarter: "Quarter", year: "Academic year" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const toUtc = (day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const fromUtc = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (day, n) => fromUtc(toUtc(day) + n * 86400000);
// Whole days from a to b (b - a).
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000);
const ayCode = (start) => `AY${start}-${pad((start + 1) % 100)}`;

// A real calendar day written as YYYY-MM-DD.
export const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromUtc(toUtc(v)) === v;

// The period of the given type that contains `day`.
export function periodOf(type, day) {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  const start = m >= 7 ? y : y - 1; // the academic year's first calendar year
  switch (type) {
    case "month": return day.slice(0, 7);
    case "year": return ayCode(start);
    case "quarter": return `${ayCode(start)}-Q${Math.floor(((m + 5) % 12) / 3) + 1}`;
    case "week": {
      const dow = new Date(toUtc(day)).getUTCDay(); // 0 = Sunday
      return `W${addDays(day, -((dow + 6) % 7))}`;
    }
    default: throw new Error(`Unknown period type: ${type}`);
  }
}

// What type a period code is ("month" | "quarter" | "year" | "week"), or null if it isn't a valid code.
export function periodType(code) {
  if (typeof code !== "string") return null;
  let m;
  if ((m = /^(\d{4})-(\d{2})$/.exec(code))) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? "month" : null;
  if ((m = /^AY(\d{4})-(\d{2})(-Q([1-4]))?$/.exec(code))) {
    if (Number(m[2]) !== (Number(m[1]) + 1) % 100) return null; // AY2026-27, not AY2026-28
    return m[3] ? "quarter" : "year";
  }
  if ((m = /^W(\d{4}-\d{2}-\d{2})$/.exec(code))) return isDay(m[1]) && periodOf("week", m[1]) === code ? "week" : null;
  return null;
}

// First and last day (inclusive) of a period.
export function periodRange(code) {
  const type = periodType(code);
  if (type === "month") {
    const y = Number(code.slice(0, 4)), m = Number(code.slice(5, 7));
    return { from: ymd(y, m, 1), to: ymd(y, m, daysInMonth(y, m)) };
  }
  if (type === "year") {
    const s = Number(code.slice(2, 6));
    return { from: ymd(s, 7, 1), to: ymd(s + 1, 6, 30) };
  }
  if (type === "quarter") {
    const s = Number(code.slice(2, 6)), q = Number(code.slice(-1));
    let m = 7 + 3 * (q - 1), y = s;
    if (m > 12) { m -= 12; y += 1; }
    return { from: ymd(y, m, 1), to: ymd(y, m + 2, daysInMonth(y, m + 2)) };
  }
  if (type === "week") {
    const from = code.slice(1);
    return { from, to: addDays(from, 6) };
  }
  throw new Error(`Not a period: ${code}`);
}

export const periodDays = (code) => {
  const r = periodRange(code);
  return daysBetween(r.from, r.to) + 1;
};
export const previousPeriod = (code) => periodOf(periodType(code), addDays(periodRange(code).from, -1));

const shortDay = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;
const monthYear = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

// "Nov 2026", "Q2 2026–27 (Oct–Dec 2026)", "2026–27 (Jul 2026–Jun 2027)", "Week of Nov 30, 2026".
export function periodLabel(code) {
  const type = periodType(code);
  if (!type) return String(code);
  const r = periodRange(code);
  if (type === "month") return monthYear(r.from);
  const ay = `${code.slice(2, 6)}–${code.slice(7, 9)}`;
  if (type === "year") return `${ay} (${monthYear(r.from)}–${monthYear(r.to)})`;
  if (type === "quarter") return `${code.slice(-2)} ${ay} (${MONTHS[Number(r.from.slice(5, 7)) - 1]}–${monthYear(r.to)})`;
  return `Week of ${shortDay(r.from)}`;
}

export const WARN_AT = 0.8; // "Used" turns amber at 80% of a budget and red at 100%
const round2 = (n) => Math.round(n * 100) / 100;

// One department's budget table for one period type, from GET /api/budgets:
// data = { today, budgets: [{ department, periodType?, period, amount, setBy, updatedAt }],
//          spending: [{ department, period: 'YYYY-MM', spent }] }.
// Rows: every period with spending or a budget, plus the current one, oldest first. Monthly spending is
// added up into quarters and academic years (each month belongs to exactly one of each).
export function budgetRows(data, department, type = "month") {
  const today = data.today || new Date().toISOString().slice(0, 10);
  const current = periodOf(type, today);
  const spentBy = new Map();
  for (const s of data.spending || []) {
    if (s.department !== department) continue;
    const p = periodOf(type, `${s.period}-01`);
    spentBy.set(p, round2((spentBy.get(p) || 0) + Number(s.spent || 0)));
  }
  const budgets = (data.budgets || []).filter((b) => b.department === department && (b.periodType || periodType(b.period)) === type);
  const periods = [...new Set([current, ...spentBy.keys(), ...budgets.map((b) => b.period)])].sort();
  return periods.map((period) => {
    const b = budgets.find((x) => x.period === period);
    const spent = spentBy.get(period) ?? 0;
    const budget = b ? Number(b.amount) : null;
    const used = budget == null ? null : budget > 0 ? spent / budget : spent > 0 ? Infinity : 0;
    let estimate = null;
    if (period === current) {
      // End-of-period estimate: spending so far, continued at the same daily pace.
      const range = periodRange(period);
      const day = daysBetween(range.from, today) + 1;
      const days = periodDays(period);
      estimate = { amount: round2((spent / day) * days), day, days };
    }
    return {
      period,
      label: periodLabel(period),
      spent,
      budget,
      used,
      estimate,
      remaining: budget == null ? null : round2(budget - spent),
      // Over = spent more than the budget (exactly 100% is a warning, not over).
      over: budget != null && round2(spent - budget) > 0,
      level: budget == null ? "" : round2(spent - budget) > 0 ? "over" : used >= WARN_AT ? "warn" : "ok",
      status: period < current ? "past" : period === current ? "current" : "future",
      setBy: b?.setBy || null,
      updatedAt: b?.updatedAt || null,
    };
  });
}
