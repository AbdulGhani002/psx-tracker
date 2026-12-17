// Price series for the pages, from the bars kept in the database (one
// document per name, eod:bars:SYMBOL, brought up to date every evening from
// the exchange's closing file). The exchange itself is not asked.

import { connectDb } from "@/lib/db";
import { FeedSnapshotModel } from "@/lib/models/FeedSnapshot";
import { loadBars } from "@/lib/quant/universe";
import { mongoBarsCache } from "@/lib/quant/store";
import type { EodBar, EodPoint } from "./psx-eod";

// The bars arrive every weekday evening; over a weekend or a holiday the last
// ones are what there is. A week is the limit, not a day.
const MAX_AGE_HOURS = 24 * 7;

// Whole series, 24 years of them where there are 24 years.
export async function eodBarsCached(symbols: string[]): Promise<Map<string, EodBar[]>> {
  return loadBars(symbols, mongoBarsCache(MAX_AGE_HOURS));
}

// --- the last year of each series, which is all a page needs. It stays in
// memory and is read again only when its document has changed.

const PREFIX = "eod:bars:";
export const RECENT_SESSIONS = 260;
const A_PAGE = 60; // more names than this is a job over the whole exchange: nothing of it stays in memory
const recent = new Map<string, { at: number; bars: EodBar[] }>();

// The end of each series, oldest first; a name with no series is left out.
// The arrays are shared between callers: read them, do not change them. For
// a job over many names, `sessions` is how much of each it wants.
export async function recentBars(symbols: string[], sessions = RECENT_SESSIONS): Promise<Map<string, EodBar[]>> {
  const out = new Map<string, EodBar[]>();
  const names = [...new Set(symbols)];
  if (names.length === 0) return out;
  await connectDb();
  const heads = (await FeedSnapshotModel.find({ key: { $in: names.map((s) => PREFIX + s) } }, { key: 1, updatedAt: 1 }).lean()) as any[];
  const changed = heads.filter((h) => recent.get(String(h.key).slice(PREFIX.length))?.at !== new Date(h.updatedAt).getTime()).map((h) => String(h.key));
  if (changed.length > 0) {
    const many = changed.length > A_PAGE;
    const docs = (await FeedSnapshotModel.aggregate([{ $match: { key: { $in: changed } } }, { $project: { key: 1, updatedAt: 1, bars: { $slice: ["$data.bars", many ? -sessions : -RECENT_SESSIONS] } } }])) as any[];
    for (const d of docs) {
      if (!Array.isArray(d.bars) || d.bars.length === 0) continue;
      const s = String(d.key).slice(PREFIX.length);
      if (many) out.set(s, d.bars);
      else recent.set(s, { at: new Date(d.updatedAt).getTime(), bars: d.bars });
    }
  }
  for (const h of heads) {
    const s = String(h.key).slice(PREFIX.length);
    const r = recent.get(s);
    if (r && !out.has(s)) out.set(s, r.bars);
  }
  return out;
}

export async function eodSeriesCached(symbol: string): Promise<EodPoint[]> {
  const m = await eodBarsCached([symbol]);
  return (m.get(symbol) ?? []).map((b) => ({ date: b.date, close: b.close }));
}

export async function manyEodCached(symbols: string[]): Promise<Map<string, EodPoint[]>> {
  const m = await eodBarsCached(symbols);
  const out = new Map<string, EodPoint[]>();
  for (const [s, bars] of m) out.set(s, bars.map((b) => ({ date: b.date, close: b.close })));
  return out;
}

export type IndexTicker = { symbol: string; label: string; level: number; change: number; changePct: number; date: string };

// The market line for the top bar: the KSE-100's last close against the one
// before, from the same series.
export async function indexTickers(): Promise<IndexTicker[]> {
  const wanted: Array<[string, string]> = [["KSE100", "KSE-100"], ["KMI30", "KMI-30"]];
  const m = await recentBars(wanted.map((w) => w[0]));
  const out: IndexTicker[] = [];
  for (const [symbol, label] of wanted) {
    const b = m.get(symbol);
    if (!b || b.length < 2) continue;
    const last = b[b.length - 1], prev = b[b.length - 2];
    out.push({ symbol, label, level: last.close, change: last.close - prev.close, changePct: (last.close / prev.close - 1) * 100, date: last.date });
  }
  return out;
}
