import { notFound } from "next/navigation";
import { VsIndexView } from "@/app/portfolio/tabs/VsIndexView";
import { closeOn, flowsOf, vsIndex, vsSeries, type Close } from "@/lib/calculations/vs-index";
import { SBP_POLICY_RATE_DEFAULTS } from "@/lib/timeseries/sbp-rate";

// The KSE-100 comparison on made-up trades and closes, worked out by the real
// maths, for looking at the design on a machine with no database.
// Development only.
export const dynamic = "force-dynamic";

function walk(start: number, seed: number, drift: number, swing: number): Close[] {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const out: Close[] = [];
  let level = start;
  for (let t = Date.parse("2025-03-03T00:00:00Z"); t <= Date.parse("2026-12-16T00:00:00Z"); t += 86400000) {
    const day = new Date(t).getUTCDay();
    if (day === 0 || day === 6) continue;
    level *= Math.exp(drift + swing * (rnd() + rnd() + rnd() - 1.5));
    out.push({ date: new Date(t).toISOString().slice(0, 10), close: level });
  }
  return out;
}

const NAMES: Array<[string, string, string, number]> = [
  ["PAKT", "Pakistan Tobacco Company", "Tobacco", 0.0011],
  ["MEBL", "Meezan Bank", "Commercial Banks", 0.0009],
  ["MUREB", "Murree Brewery", "Food", 0.0006],
  ["PTL", "Panther Tyres", "Automobile Parts", 0.0001],
  ["LUCK", "Lucky Cement", "Cement", -0.0006],
  ["AHCL", "Arif Habib Corporation", "Investment Companies", -0.0003],
  ["OGDC", "Oil & Gas Development Company", "Oil & Gas Exploration", 0.0004],
  ["KEL", "K-Electric", "Power Generation", 0.0004],
  ["BOP", "The Bank of Punjab", "Commercial Banks", 0.0004],
];

export default function VsIndexPreview() {
  if (process.env.NODE_ENV === "production" || process.env.DEV_PREVIEW !== "1") notFound();
  const bars = walk(118_000, 41, 0.0004, 0.022);
  const px = new Map(NAMES.map(([s, , , drift], i) => [s, walk(100, 7 + i * 13, drift, 0.035)]));
  const txs: Array<{ symbol: string; type: string; date: string; netAmount: number; shares: number }> = [];
  const add = (symbol: string, type: string, date: string, shares: number, rupees?: number) => txs.push({ symbol, type, date, shares, netAmount: rupees ?? shares * closeOn(px.get(symbol)!, date) });
  add("OGDC", "BUY", "2025-03-25", 120);
  add("OGDC", "SELL", "2025-04-02", 120);
  add("BOP", "BUY", "2025-05-12", 300);
  add("BOP", "SELL", "2025-05-15", 300);
  add("KEL", "BUY", "2025-06-02", 200);
  add("KEL", "SELL", "2025-06-09", 200);
  add("MEBL", "BUY", "2025-08-12", 4000);
  add("PAKT", "BUY", "2025-11-20", 5000);
  add("LUCK", "BUY", "2026-01-10", 2600);
  add("MUREB", "BUY", "2026-01-15", 6000);
  add("MEBL", "DIVIDEND", "2026-03-02", 0, 12400);
  add("LUCK", "SELL", "2026-05-04", 2600);
  add("AHCL", "BUY", "2026-07-08", 3600);
  add("PTL", "BUY", "2026-07-20", 2400);
  add("PAKT", "DIVIDEND", "2026-09-11", 0, 9800);
  const heldAt = (day: string) => {
    const m = new Map<string, number>();
    for (const t of txs) if (t.date <= day) m.set(t.symbol, (m.get(t.symbol) ?? 0) + (t.type === "BUY" ? t.shares : t.type === "SELL" ? -t.shares : 0));
    return m;
  };
  const worthAt = (day: string) => [...heldAt(day)].reduce((s, [sym, n]) => s + n * closeOn(px.get(sym)!, day), 0);
  const last = bars[bars.length - 1].date;
  const values = new Map([...heldAt(last)].filter(([, n]) => n > 0).map(([sym, n]) => [sym, n * closeOn(px.get(sym)!, last)]));
  const v = vsIndex({ txs, values, bars, steps: SBP_POLICY_RATE_DEFAULTS })!;
  const of = new Map(NAMES.map(([s, name, sector]) => [s, { name, sector }]));
  const line = vsSeries(bars.filter((b) => b.date >= v.from).map((b) => ({ date: b.date, value: worthAt(b.date) })), flowsOf(txs), bars);
  return <VsIndexView v={{ ...v, line, unpriced: [], rows: v.rows.map((r) => ({ ...r, name: of.get(r.symbol)!.name, sector: of.get(r.symbol)!.sector, held: values.has(r.symbol) })) }} />;
}
