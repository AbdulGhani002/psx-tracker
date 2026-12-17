// The shares against the same money in the KSE-100, in rupees. Every rupee
// paid for a share buys the index at that day's close instead, and every
// rupee a sale or a dividend brought back comes out of it the same day. The
// same again at the State Bank's policy rate, interest added daily.
// Pure; the figures come from lib/analytics/vs-index.ts.

import { policyRateOn, type RateStep } from "@/lib/timeseries/sbp-rate";

type Tx = { symbol: string; type: string; date: string | Date; netAmount?: number; totalAmount?: number };
export type Close = { date: string; close: number };
export type Flow = { symbol: string; date: string; rupees: number }; // above zero: paid for shares; below: money back

export type VsRow = { symbol: string; paid: number; value: number; gain: number; index: number; ahead: number };
export type VsIndex = { from: string; to: string; gain: number; index: number; ahead: number; policy: number; rows: VsRow[] };
export type VsPoint = { date: string; shares: number; index: number };

const DAY = 86400000;
const isoOf = (d: string | Date) => new Date(d).toISOString().slice(0, 10);

export function flowsOf(txs: Tx[]): Flow[] {
  const out: Flow[] = [];
  for (const t of txs) {
    const size = Math.abs(Number(t.netAmount || t.totalAmount || 0));
    const sign = t.type === "BUY" || t.type === "RIGHT" ? 1 : t.type === "SELL" || t.type === "DIVIDEND" ? -1 : 0;
    if (sign !== 0 && size > 0) out.push({ symbol: t.symbol, date: isoOf(t.date), rupees: sign * size });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// The last close on or before a day; the first one there is for a day before
// the series starts.
export function closeOn(bars: Close[], day: string): number {
  let lo = 0, hi = bars.length - 1, at = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date <= day) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return bars[at].close;
}

// What a rupee put in on a day has grown to by `to`, at the policy rate.
export function policyGrowth(from: string, to: string, steps: RateStep[]): (day: string) => number {
  const start = Date.parse(from + "T00:00:00Z");
  const days = Math.max(0, Math.round((Date.parse(to + "T00:00:00Z") - start) / DAY));
  const grown = [1];
  for (let i = 0; i < days; i++) grown.push(grown[i] * (1 + policyRateOn(new Date(start + i * DAY).toISOString().slice(0, 10), steps) / 36500));
  return (day) => grown[days] / grown[Math.max(0, Math.min(days, Math.round((Date.parse(day + "T00:00:00Z") - start) / DAY)))];
}

// `values` is what each share still held is worth now. A share held with no
// price has no value to compare, so `skip` leaves it out of both sides.
export function vsIndex(o: { txs: Tx[]; values: Map<string, number>; bars: Close[]; steps: RateStep[]; skip?: Set<string> }): VsIndex | null {
  const flows = flowsOf(o.txs).filter((f) => !o.skip?.has(f.symbol));
  const last = o.bars[o.bars.length - 1];
  if (!last || flows.length === 0) return null;
  const grown = policyGrowth(flows[0].date, last.date, o.steps);
  const by = new Map<string, { paid: number; net: number; units: number }>();
  let saved = 0;
  for (const f of flows) {
    const x = by.get(f.symbol) ?? { paid: 0, net: 0, units: 0 };
    if (f.rupees > 0) x.paid += f.rupees;
    x.net += f.rupees;
    x.units += f.rupees / closeOn(o.bars, f.date);
    by.set(f.symbol, x);
    saved += f.rupees * (grown(f.date) - 1);
  }
  const rows = [...by].map(([symbol, x]) => {
    const value = o.values.get(symbol) ?? 0;
    const gain = value - x.net;
    const index = x.units * last.close - x.net;
    return { symbol, paid: x.paid, value, gain, index, ahead: gain - index };
  });
  rows.sort((a, b) => b.ahead - a.ahead);
  const sum = (k: "gain" | "index") => rows.reduce((s, r) => s + r[k], 0);
  const gain = sum("gain"), index = sum("index");
  return { from: flows[0].date, to: last.date, gain, index, ahead: gain - index, policy: saved, rows };
}

// Both gains day by day: the shares' from what they were worth each day, the
// index's from the units the same rupees had bought by then.
export function vsSeries(worth: Array<{ date: string; value: number }>, flows: Flow[], bars: Close[]): VsPoint[] {
  const out: VsPoint[] = [];
  let i = 0, net = 0, units = 0;
  for (const w of worth) {
    while (i < flows.length && flows[i].date <= w.date) {
      net += flows[i].rupees;
      units += flows[i].rupees / closeOn(bars, flows[i].date);
      i++;
    }
    out.push({ date: w.date, shares: w.value - net, index: units * closeOn(bars, w.date) - net });
  }
  return out;
}
