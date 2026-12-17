import "server-only";
import { cache } from "react";
import { getAllTransactions, getPortfolioSummary } from "@/lib/data";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { getPolicyHistory } from "@/lib/market-history";
import { computeBenchmarkCached } from "@/lib/feeds/benchmark";
import { eodSeriesCached } from "@/lib/timeseries/eod-cache";
import { flowsOf, vsIndex, vsSeries, type VsIndex, type VsPoint, type VsRow } from "@/lib/calculations/vs-index";

// The shares against the same money in the KSE-100 (lib/calculations/vs-index):
// every trade and dividend in the ledger, the shares at the prices the rest of
// the app uses, the index at its closes. Parked shares count, as they do in
// the total return.

export type VsView = Omit<VsIndex, "rows"> & {
  rows: Array<VsRow & { name: string; sector: string; held: boolean }>;
  line: VsPoint[];
  unpriced: string[];
};

async function _getVsIndex(): Promise<VsView | null> {
  const uid = await getCurrentUserId();
  if (!uid) return null;
  const [summary, txs, bars, steps, bench] = await Promise.all([
    getPortfolioSummary(),
    getAllTransactions(),
    eodSeriesCached("KSE100"),
    getPolicyHistory(),
    computeBenchmarkCached("ALL", uid).catch(() => null),
  ]);
  const positions = [...summary.positions, ...summary.parked];
  const held = positions.filter((p) => p.shares > 0);
  const unpriced = held.filter((p) => !p.priceKnown).map((p) => p.symbol);
  const skip = new Set(unpriced);
  const v = vsIndex({ txs, values: new Map(held.map((p) => [p.symbol, p.marketValue])), bars, steps, skip });
  if (!v) return null;
  // The day-by-day worth is the kept series behind the other charts; its last
  // day gives way to today's figures.
  const worth = (bench?.series?.points ?? []).filter((p) => p.date < v.to).map((p) => ({ date: p.date, value: p.portfolioValue }));
  const line = worth.length > 0 && unpriced.length === 0 ? [...vsSeries(worth, flowsOf(txs), bars), { date: v.to, shares: v.gain, index: v.index }] : [];
  const of = new Map(positions.map((p) => [p.symbol, p]));
  return { ...v, unpriced, line, rows: v.rows.map((r) => ({ ...r, name: of.get(r.symbol)?.name ?? "", sector: of.get(r.symbol)?.sector ?? "", held: (of.get(r.symbol)?.shares ?? 0) > 0 })) };
}
export const getVsIndex = cache(_getVsIndex);
