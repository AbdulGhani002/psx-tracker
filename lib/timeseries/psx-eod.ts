// Fetches daily end-of-day series from dps.psx.com.pk/timeseries/eod/{SYMBOL}.
// Works for both stock symbols and indices (KSE100, KMI30, etc.).
// Response: { status: 1, data: [[unix_ts_seconds, close, volume, vwap], ...] }

import { dpsFetch } from "@/lib/prices/dps";

export type EodPoint = { date: string; close: number };

// A close with its volume and VWAP, which charts want; most of the app is
// built on the close alone.
export type EodBar = { date: string; close: number; volume: number; vwap: number };

export async function fetchEodBars(symbolOrIndex: string): Promise<EodBar[]> {
  const url = `https://dps.psx.com.pk/timeseries/eod/${encodeURIComponent(symbolOrIndex)}`;
  const res = await dpsFetch(url, { headers: { accept: "application/json" } }, { relay: false, timeoutMs: 8000 });
  if (!res.ok) return [];
  const body = await res.json();
  if (!body || body.status !== 1 || !Array.isArray(body.data)) return [];
  const out: EodBar[] = [];
  for (const row of body.data as unknown[]) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const ts = Number(row[0]);
    const close = Number(row[1]);
    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
    const volume = Number(row[2]);
    const vwap = Number(row[3]);
    out.push({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      vwap: Number.isFinite(vwap) && vwap > 0 ? vwap : close,
    });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}
