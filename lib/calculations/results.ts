// Company results by period. The exchange's page for a company has a
// Quarterly table (its last four quarters, never the fourth one) beside the
// Annual one; both are kept as they appear, so the history grows past what
// the page shows. The results letter has the same figures the day the board
// approves them: letterResult() takes them from its text, but only when last
// year's figures printed beside them are the ones on file.
// Pure; the reading and the sending are in lib/results.ts.

export type Period = { fiscalYear: number; quarter: number }; // quarter 4 is the whole year
export type Result = Period & {
  profit: number | null; // after tax, thousands of rupees, as the exchange lists it
  eps: number | null;
  sales: number | null; // thousands; total income for a bank
  source?: string; // "psx" (the table) or "letter"
  seenAt?: string | null; // when it first appeared here; null for what was there at the first reading
};

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (p: Period) => `${p.fiscalYear}-${p.quarter}`;
const DAY = 86400000;

// The last day of a period, for a company whose year ends in month `yearEnd`.
export function periodEnd(p: Period, yearEnd: number): string {
  return new Date(Date.UTC(p.fiscalYear, yearEnd - 12 + 3 * p.quarter, 0)).toISOString().slice(0, 10);
}

// The period that ends in a month, or null when none does.
export function periodOf(endIso: string, yearEnd: number): Period | null {
  const [y, m] = endIso.split("-").map(Number);
  const after = (((m - yearEnd) % 12) + 12) % 12;
  if (after % 3 !== 0) return null;
  return after === 0 ? { fiscalYear: y, quarter: 4 } : { fiscalYear: m > yearEnd ? y + 1 : y, quarter: after / 3 };
}

// What a letter of `day` can be the results of: the two periods last ended.
export function periodsBefore(day: string, yearEnd: number, count = 2): Period[] {
  const [y, m] = day.split("-").map(Number);
  const out: Period[] = [];
  for (let back = 0; back < 12 && out.length < count; back++) {
    const end = new Date(Date.UTC(y, m - 1 - back, 0)).toISOString().slice(0, 10);
    const p = periodOf(end, yearEnd);
    if (p) out.push(p);
  }
  return out;
}

export const findPeriod = (rows: Result[], p: Period): Result | null => rows.find((r) => r.fiscalYear === p.fiscalYear && r.quarter === p.quarter) ?? null;
export const yearBefore = (p: Period): Period => ({ fiscalYear: p.fiscalYear - 1, quarter: p.quarter });

// The rows kept with the ones just read. A period not seen before gets the
// time it appeared, which is what sends the message; at a company's first
// reading nothing is new, and an old year turning up late is not news.
export function mergeResults(kept: Result[], read: Result[], now: string, yearEnd: number): Result[] {
  const by = new Map(kept.map((r) => [keyOf(r), r]));
  for (const r of read) {
    if (r.profit == null && r.eps == null) continue;
    const old = by.get(keyOf(r));
    const recent = Date.parse(now) - Date.parse(periodEnd(r, yearEnd)) < 200 * DAY;
    by.set(keyOf(r), { ...r, source: r.source ?? "psx", seenAt: old ? old.seenAt ?? null : kept.length > 0 && recent ? now : null });
  }
  return [...by.values()].sort((a, b) => b.fiscalYear - a.fiscalYear || b.quarter - a.quarter);
}

// EPS over the last twelve months: the last full year, with this year's
// quarters in and the same quarters of last year out. Null when one of them
// is not on file.
export function trailingEps(rows: Result[], p: Period): number | null {
  if (p.quarter === 4) return findPeriod(rows, p)?.eps ?? null;
  let sum = findPeriod(rows, { fiscalYear: p.fiscalYear - 1, quarter: 4 })?.eps ?? null;
  for (let q = 1; q <= p.quarter && sum != null; q++) {
    const now = findPeriod(rows, { fiscalYear: p.fiscalYear, quarter: q })?.eps;
    const then = findPeriod(rows, { fiscalYear: p.fiscalYear - 1, quarter: q })?.eps;
    sum = now != null && then != null ? sum + now - then : null;
  }
  return sum == null ? null : Math.round(sum * 100) / 100;
}

// --- the letter

type Num = { value: number; cents: boolean; from: number; to: number };
type Pair = { now: number; then: number; cents: boolean; page: number; diluted: boolean };

// The numbers on a line. Scans put a space inside some ("4,498, 584,936")
// and read a comma for a point ("30,71"); `loose` joins the first kind.
function numbersOn(line: string, loose: boolean): Num[] {
  const grouped = loose ? "\\d{1,3}(?:\\s?[,.]\\s?\\d{3}(?!\\d))+" : "\\d{1,3}(?:[,.]\\d{3}(?!\\d))+";
  const re = new RegExp(`(\\(\\s?)?(${grouped}(?:\\.\\d{1,2}(?!\\d))?|\\d+[.,]\\d{2}(?!\\d)|\\d+)(\\s?\\))?`, "g");
  const out: Num[] = [];
  for (const m of line.matchAll(re)) {
    const raw = m[2].replace(/\s/g, "");
    const cents = /^\d+[.,]\d{2}$/.test(raw);
    const point = cents ? raw.replace(",", ".") : /[,.]\d{3}\.\d{1,2}$/.test(raw) ? raw.replace(/[,.](?=\d{3})/g, "") : raw.replace(/[,.]/g, "");
    const value = Number(point) * (m[1] || m[3] ? -1 : 1);
    if (Number.isFinite(value)) out.push({ value, cents, from: m.index!, to: m.index! + m[0].length });
  }
  return out;
}

// Every two numbers that stand side by side in a table row, with no word
// between them: this period's figure, then last year's.
function pairsOn(text: string, page: number): Pair[] {
  const out: Pair[] = [];
  let above = "";
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    const line = raw.replace(/\bRs\.?/gi, "   ");
    // A row of its own for diluted EPS, not the second line of "basic and
    // diluted": the exchange lists the basic one.
    const diluted = /diluted/i.test(raw) && !/basic/i.test(raw) && (!/basic/i.test(above) || /\d[.,]\d{2}\b/.test(above));
    above = raw;
    const seen = new Set<string>();
    for (const loose of [false, true]) {
      const nums = numbersOn(line, loose);
      for (let i = 1; i < nums.length; i++) {
        const [a, b] = [nums[i - 1], nums[i]];
        if (a.value === b.value || a.cents !== b.cents || /[A-Za-z]/.test(line.slice(a.to, b.from))) continue;
        const key = `${a.value}|${b.value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ now: a.value, then: b.value, cents: a.cents, page, diluted });
      }
    }
  }
  return out;
}

const onlyConsolidated = (text: string) => /\bconsolidated\b/i.test(text.replace(/un-?\s?consolidated/gi, ""));
// A letter's figures are in rupees, thousands or millions; the file's are in
// thousands. [factor, how far apart the same figure can print]
const UNITS: Array<[number, number]> = [[0.001, 1.5], [1, 1.5], [1000, 510]];

// Whether last year's profit, as on file, stands in a row of the page.
export const printsLastYear = (text: string, last: { profit: number | null }): boolean =>
  last.profit != null && pairsOn(text, 0).some((p) => !p.cents && UNITS.some(([k, near]) => Math.abs(p.then * k - last.profit!) <= near));

export type LetterFigures = { profit: number; eps: number; how: "figures" | "twice" | "restated" };

// Profit and EPS from the pages read so far, or null while they cannot be
// told for sure. `last` is the same period a year before, as on file, and
// `shares` the shares in issue. Accepted:
//   figures   last year's profit stands there as on file, with last year's
//             EPS, or an EPS that this year's profit makes exactly
//   twice     the profit does, on two pages, and no EPS could be read
//   restated  one of the two was restated, or (once every page is read) both
//             a little, with each year's profit and EPS agreeing
export function letterResult(pages: string[], last: { profit: number | null; eps: number | null }, shares: number | null, all = false): LetterFigures | null {
  if (last.profit == null || last.eps == null || Math.abs(last.profit) < 10_000 || last.eps === 0) return null;
  const count = shares && shares > 0 ? shares : (last.profit * 1000) / last.eps;
  if (!(count > 0)) return null;
  const agrees = (thousands: number, eps: number, within: number) => Math.abs((thousands * 1000) / count - eps) <= 0.011 + within * Math.abs(eps);
  const pairs = pages.flatMap((t, i) => pairsOn(t, i));
  const eps = pairs.filter((p) => p.cents);
  const money = pairs.filter((p) => !p.cents);

  const same: Array<{ profit: number; page: number }> = [];
  for (const p of money) for (const [k, near] of UNITS) if (Math.abs(p.then * k - last.profit) <= near) same.push({ profit: Math.round(p.now * k), page: p.page });
  const sameEps = eps.filter((e) => Math.abs(e.then - last.eps!) < 0.005);

  for (const e of sameEps) for (const p of same) if (agrees(p.profit, e.now, 0.02)) return { profit: p.profit, eps: e.now, how: "figures" };

  if (agrees(last.profit, last.eps, 0.01)) {
    for (const p of same) for (const e of eps) if (!e.diluted && agrees(p.profit, e.now, 0.001)) return { profit: p.profit, eps: e.now, how: "figures" };
    for (const p of same) {
      if (!same.some((x) => x.page !== p.page && Math.abs(x.profit - p.profit) <= 1)) continue;
      return { profit: p.profit, eps: Math.round((p.profit * 1000 * 100) / count) / 100, how: "twice" };
    }
  }

  const restated = (candidates: Pair[]) => {
    const found: LetterFigures[] = [];
    for (const e of candidates) {
      for (const p of money) {
        if (p.page !== e.page) continue;
        for (const [k] of UNITS) {
          if (Math.abs(p.then * k - last.profit!) > 0.05 * Math.abs(last.profit!) || !agrees(p.now * k, e.now, 0.01) || !agrees(p.then * k, e.then, 0.01)) continue;
          found.push({ profit: Math.round(p.now * k), eps: e.now, how: "restated" });
        }
      }
    }
    return found;
  };
  const one = restated(sameEps);
  if (one.length > 0) return one[0];
  if (!all) return null;
  const both = restated(eps.filter((e) => !e.diluted && Math.abs(e.then - last.eps!) <= 0.05 * Math.abs(last.eps!) && !onlyConsolidated(pages[e.page])));
  return both.length > 0 && both.every((x) => x.eps === both[0].eps) ? both[0] : null;
}

// --- the message

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayText = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export function rupees(thousands: number): string {
  const t = Math.abs(thousands);
  if (t >= 1_000_000) return `Rs ${(t / 1_000_000).toFixed(2)} billion`;
  return `Rs ${(t / 1000).toFixed(t >= 100_000 ? 0 : 1)} million`;
}

function change(now: number, then: number): string {
  const pct = (now / then - 1) * 100;
  const size = Math.abs(pct);
  if (size < 0.5) return "about the same as";
  if (pct > 900) return `${(now / then).toFixed(0)} times`;
  return `${pct > 0 ? "up" : "down"} ${size.toFixed(size < 10 ? 1 : 0)}% from`;
}

export function profitLine(now: number, then: number | null): string {
  const head = `${now < 0 ? "Loss" : "Profit"} ${rupees(now)}`;
  if (then == null) return head;
  if (now >= 0 && then > 0) return `${head}, ${change(now, then)} ${rupees(then)} a year before`;
  return `${head}, against a ${then < 0 ? "loss" : "profit"} of ${rupees(then)} a year before`;
}

const perShare = (v: number) => `${v < 0 ? "−" : ""}Rs ${Math.abs(v).toFixed(2)}`;

export type ResultNews = {
  symbol: string;
  period: Period;
  end: string; // the period's last day
  now: Result;
  then: Result | null; // the same period a year before
  trailing: number | null; // EPS of the last twelve months
  price: number | null;
  dividend: { rsPerShare: number | null; bookClosure: string | null } | null; // null when the letter was not read; rsPerShare null for none
};

export function resultMessage(n: ResultNews): string {
  const lines = [`📑 <b>${n.symbol} results, ${n.period.quarter === 4 ? "year" : "quarter"} to ${dayText(n.end)}</b>`];
  if (n.now.profit != null) lines.push(profitLine(n.now.profit, n.then?.profit ?? null));
  if (n.now.eps != null) lines.push(`EPS ${perShare(n.now.eps)}${n.then?.eps != null ? `, was ${perShare(n.then.eps)}` : ""}`);
  if (n.dividend) lines.push(n.dividend.rsPerShare == null ? "No dividend this time" : `Dividend ${perShare(n.dividend.rsPerShare)} a share${n.dividend.bookClosure ? `, book closure ${dayText(n.dividend.bookClosure)}` : ""}`);
  if (n.trailing != null && n.price != null && n.price > 0) {
    if (n.trailing > 0) lines.push(`Last 12 months: EPS ${perShare(n.trailing)}, and at ${perShare(n.price)} the share costs ${(n.price / n.trailing).toFixed(1)} times that`);
    else if (n.period.quarter !== 4) lines.push(`Last 12 months: EPS ${perShare(n.trailing)}`);
  }
  return lines.map((l, i) => (i === 0 ? l : `   ${l}`)).join("\n");
}
