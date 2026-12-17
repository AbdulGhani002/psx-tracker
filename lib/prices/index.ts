import { connectDb } from "@/lib/db";
import { PriceSnapshotModel } from "@/lib/models";
import { StubFetcher } from "./stub";
import { PSXScraperFetcher } from "./scraper";
import { isMarketHoursNow, type CompanyInfo, type PriceFetcher, type PriceQuote } from "./types";
import { listings } from "@/lib/listings";
import { recentBars } from "@/lib/timeseries/eod-cache";
import type { EodBar } from "@/lib/timeseries/psx-eod";

export type { PriceQuote, CompanyInfo } from "./types";

const CACHE_TTL_MS = 15 * 60 * 1000;

let activeFetcher: PriceFetcher | null = null;

export function getFetcher(): PriceFetcher {
  if (activeFetcher) return activeFetcher;
  const strategy = process.env.PRICE_FETCHER_STRATEGY ?? "psx-scraper";
  activeFetcher = strategy === "stub" ? new StubFetcher() : new PSXScraperFetcher();
  return activeFetcher;
}

// Latest snapshot per symbol in ONE aggregation, instead of a query per symbol
// (every page that prices the portfolio used to fan out N round-trips).
async function readLatestBatch(symbols: string[]): Promise<Map<string, PriceQuote>> {
  const upper = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const m = new Map<string, PriceQuote>();
  if (upper.length === 0) return m;
  const rows: any[] = await PriceSnapshotModel.aggregate([
    { $match: { symbol: { $in: upper } } },
    { $sort: { symbol: 1, timestamp: -1 } }, // in the order of the index, so only each name's newest is read
    { $group: { _id: "$symbol", price: { $first: "$price" }, timestamp: { $first: "$timestamp" }, source: { $first: "$source" }, asOf: { $first: "$asOf" } } },
  ]);
  for (const r of rows) m.set(r._id, { symbol: r._id, price: r.price, timestamp: new Date(r.timestamp), source: r.source, asOf: r.asOf || undefined });
  return m;
}

export type PriceFreshness = {
  timestamp: Date;
  ageDays: number; // since WE last got a real quote — the silent-fallback window
  asOf: string; // PSX's own "As of …" text, when the scraper captured one
  source: string;
};

// How old is the price each page is showing? getPrices falls back to the last
// stored snapshot when the scraper fails, silently — this is the surface that
// makes that fallback visible so a weeks-old price can't pose as live.
export async function getPriceFreshness(symbols: string[]): Promise<Map<string, PriceFreshness>> {
  await connectDb();
  const m = new Map<string, PriceFreshness>();
  const latest = await readLatestBatch(symbols);
  for (const [sym, q] of latest) {
    m.set(sym, {
      timestamp: q.timestamp,
      ageDays: (Date.now() - q.timestamp.getTime()) / 86400000,
      asOf: q.asOf ?? "",
      source: q.source,
    });
  }
  return m;
}

function isFresh(snap: PriceQuote): boolean {
  return Date.now() - snap.timestamp.getTime() < CACHE_TTL_MS;
}

async function writeSnapshot(q: PriceQuote): Promise<void> {
  await PriceSnapshotModel.create({
    symbol: q.symbol,
    price: q.price,
    timestamp: q.timestamp,
    source: q.source,
    isMarketHours: isMarketHoursNow(q.timestamp),
    asOf: q.asOf ?? "",
  });
}

export async function getPrices(symbols: string[]): Promise<Map<string, number>> {
  await connectDb();
  const out = new Map<string, number>();
  const fetcher = getFetcher();
  const upper = symbols.map((s) => s.toUpperCase());

  const cache = await readLatestBatch(upper); // single round-trip
  const stale: string[] = [];
  for (const sym of upper) {
    const cached = cache.get(sym);
    if (cached && isFresh(cached)) out.set(sym, cached.price);
    else stale.push(sym);
  }

  if (stale.length > 0) {
    const fresh = await fetcher.fetchBatch(stale);
    for (const [sym, quote] of fresh) {
      out.set(sym, quote.price);
      try { await writeSnapshot(quote); } catch { /* swallow */ }
    }
    // Anything the portal would not give: the last close of the series kept
    // from the exchange's closing file, if it is newer than the snapshot;
    // else the last snapshot. After the close those are the same number.
    const missing = stale.filter((s) => !out.has(s));
    if (missing.length > 0) {
      // The series are a fallback, not a requirement.
      const bars = await recentBars(missing, 1).catch(() => new Map<string, EodBar[]>());
      for (const sym of missing) {
        const cached = cache.get(sym);
        const b = bars.get(sym);
        const last = b && b.length ? b[b.length - 1] : null;
        const lastTs = last ? Date.parse(last.date + "T11:00:00Z") : 0;
        if (last && (!cached || lastTs > cached.timestamp.getTime())) out.set(sym, last.close);
        else if (cached) out.set(sym, cached.price);
      }
    }
  }

  return out;
}

export async function refreshPrice(symbol: string): Promise<PriceQuote | null> {
  await connectDb();
  const q = await getFetcher().fetchPrice(symbol);
  if (q) {
    try { await writeSnapshot(q); } catch { /* swallow */ }
  }
  return q;
}

// A company's name and sector: from its page when one is kept, else from the
// exchange's list, so a share new to the app is named before the sweep reads it.
export async function getCompanyInfo(symbol: string): Promise<CompanyInfo | null> {
  const fetcher = getFetcher();
  const info = fetcher.fetchCompanyInfo ? await fetcher.fetchCompanyInfo(symbol).catch(() => null) : null;
  if (info) return info;
  const listed = listings().find((l) => l.symbol === symbol.toUpperCase());
  return listed ? { symbol: listed.symbol, name: listed.name, sector: listed.sectorName } : null;
}
