import "server-only";
import { connectDb } from "@/lib/db";
import { AnnouncementModel, FeedSnapshotModel } from "@/lib/models";
import { listings } from "@/lib/listings";
import { runAsUser } from "@/lib/auth/current-user";
import { getBookFigures } from "@/lib/analytics/dashboard";
import { fetchIndexConstituents } from "@/lib/timeseries/dps-indices";
import { KSE100_FALLBACK } from "@/lib/quant/universe";
import { SHEET_PREFIX } from "@/lib/quant/sheet-bars";
import type { DayRow } from "@/lib/timeseries/psx-history";
import { addDays, backtest, emptyBook, equalWeightIndex, equityOf, market, prepare, prepareIndex, riskPctOf, signalAt, spliceIndex, stats, stepDay, SWING, targetsOf, watchAt, type Backtest, type Bar, type Book, type DayEvent, type Open, type Series, type Signal, type Stats, type Watch } from "@/lib/calculations/swing";
import { dayLabel, isWeekday, lastTradingDay } from "@/lib/calculations/sweep";
import { marketHolidays } from "@/lib/market-calendar";
import { appOrigin } from "@/lib/auth/mailer";

// The swing book each night (lib/calculations/swing): the KSE-100 shares
// from the kept index page, their bars from the feed store with the real
// open, high and low from the exchange's closing files (kept since 23 Sep
// 2026), and a paper book per user that trades every signal at the next
// open. Before the closing files, a bar's high and low are the close and the
// day's average price stretched by how far real highs and lows sat from them
// once both were known: the backtest says so.

const STATE = (userId: string) => `swing:state:${userId}`;
const SCAN = (userId: string) => `swing:scan:${userId}`;
const BACKTEST = "swing:backtest";
const LIVE_BARS = 320;
const pkToday = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);

type Raw = { date: string; close: number; volume: number; vwap: number };
type State = { book: Book; lastDay: string; capitalSetOn: string; startedOn: string };

// tp1 is worked from the signal's close; once filled it is entry plus twice
// the entry less the stop. ma20 is where target 2 stands today: the rest
// sells after a close below it.
export type SwingBuy = { symbol: string; sector: string; close: number; limit: number; stop: number; stopPct: number; tp1: number; ma20: number; volX: number; shares: number; riskRs: number; cost: number; rs: number; pullbackDays: number };
export type SwingHeld = Open & { close: number; r: number; tp1: number; ma20: number | null };
export type SwingPass = { symbol: string; close: number; stop: number; why: string };
export type SwingScan = {
  day: string;
  market: { on: boolean; close: number; ma: number } | null;
  capital: number;
  equity: number;
  ddPct: number;
  riskPct: number;
  riskRs: number;
  buys: SwingBuy[];
  passed: SwingPass[];
  watch: Watch[];
  open: SwingHeld[];
  events: DayEvent[];
  breaker: string | null;
  universe: number;
};

async function sheetDays(limit: number): Promise<Array<{ date: string; rows: DayRow[] }>> {
  const docs = (await FeedSnapshotModel.find({ key: { $gt: SHEET_PREFIX, $lt: SHEET_PREFIX + "~" } }, { key: 1, data: 1 }).sort({ key: -1 }).limit(limit).lean()) as any[];
  return docs.map((d) => ({ date: String(d.key).slice(SHEET_PREFIX.length), rows: (d.data?.rows ?? []) as DayRow[] })).filter((s) => s.rows.length > 0).reverse();
}

async function latestSheetDay(): Promise<string | null> {
  const d: any = await FeedSnapshotModel.findOne({ key: { $gt: SHEET_PREFIX, $lt: SHEET_PREFIX + "~" } }, { key: 1 }).sort({ key: -1 }).lean();
  return d ? String(d.key).slice(SHEET_PREFIX.length) : null;
}

async function universe(): Promise<string[]> {
  const kept = await fetchIndexConstituents("KSE100", false).catch(() => []);
  const syms = kept.map((r) => r.symbol);
  return syms.length >= 60 ? syms : [...KSE100_FALLBACK];
}

async function rawBars(symbols: string[]): Promise<Map<string, Raw[]>> {
  const docs = (await FeedSnapshotModel.find({ key: { $in: symbols.map((s) => `eod:bars:${s}`) } }, { key: 1, data: 1 }).lean()) as any[];
  const out = new Map<string, Raw[]>();
  for (const d of docs) {
    const bars = (Array.isArray(d.data) ? d.data : d.data?.bars ?? []) as Raw[];
    out.set(String(d.key).slice("eod:bars:".length), bars);
  }
  return out;
}

// How far a real high sits above the higher of the close and the average
// price, and a real low below the lower: the median over every share and day
// both are known.
function calibrate(raw: Map<string, Raw[]>, sheets: Array<{ date: string; rows: DayRow[] }>): { up: number; down: number; samples: number } {
  const ups: number[] = [], downs: number[] = [];
  for (const sh of sheets) for (const [sym, , high, low, close] of sh.rows) {
    const bars = raw.get(sym);
    const b = bars?.find((x) => x.date === sh.date);
    if (!b || !(b.vwap > 0) || !(close > 0)) continue;
    ups.push(high / Math.max(b.close, b.vwap) - 1);
    downs.push(1 - low / Math.min(b.close, b.vwap));
  }
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
  return { up: Math.max(0, med(ups)), down: Math.max(0, med(downs)), samples: ups.length };
}

function toBars(sym: string, raw: Raw[], real: Map<string, Map<string, DayRow>>, cal: { up: number; down: number }): Bar[] {
  return raw.map((b) => {
    const row = real.get(b.date)?.get(sym);
    if (row) return { date: b.date, open: row[1], high: row[2], low: row[3], close: row[4], volume: row[5] };
    const v = b.vwap > 0 ? b.vwap : b.close;
    return { date: b.date, open: v, high: Math.max(b.close, v) * (1 + cal.up), low: Math.min(b.close, v) * (1 - cal.down), close: b.close, volume: b.volume };
  });
}

async function loadSeries(full: boolean): Promise<{ series: Series[]; index: ReturnType<typeof prepareIndex>; cal: { up: number; down: number; samples: number }; indexFrom: string | null; standIn: string | null; realFrom: string | null }> {
  const syms = await universe();
  const [raw, sheets, ixDoc] = await Promise.all([rawBars(syms), sheetDays(400), FeedSnapshotModel.findOne({ key: "eod:bars:KSE100" }, { data: 1 }).lean() as Promise<any>]);
  const real = new Map(sheets.map((s) => [s.date, new Map(s.rows.map((r) => [r[0], r]))]));
  const cal = calibrate(raw, sheets.slice(-30));
  const sector = new Map(listings().map((l) => [l.symbol, l.sectorName || l.sector || "Other"]));
  const series: Series[] = [];
  for (const sym of syms) {
    const r = raw.get(sym);
    if (!r || r.length < SWING.longMa + 30) continue;
    series.push(prepare(sym, sector.get(sym) ?? "Other", toBars(sym, full ? r : r.slice(-LIVE_BARS), real, cal)));
  }
  const recent = ((Array.isArray(ixDoc?.data) ? ixDoc.data : ixDoc?.data?.bars) ?? []) as Raw[];
  let points = recent.map((b) => ({ date: b.date, close: b.close }));
  let standIn: string | null = null;
  if (full && points.length) {
    // Before the exchange's own series starts (Sep 2021; Yahoo's ^KSE is
    // gone), an equal-weight index of the same shares stands in.
    const stand = equalWeightIndex(series.map((s) => s.bars.map((b) => ({ date: b.date, close: b.close }))), points[0].date);
    if (stand.length > SWING.marketMa) {
      standIn = stand[0].date;
      points = spliceIndex(stand, points);
    }
  }
  return { series, index: prepareIndex(points), cal, indexFrom: points[0]?.date ?? null, standIn, realFrom: recent[0]?.date ?? null };
}

async function boardAheadSet(day: string): Promise<Set<string>> {
  const rows = (await AnnouncementModel.find({ kind: "board", announcedAt: { $gte: new Date(addDays(day, -10) + "T00:00:00Z") } }, { symbol: 1, title: 1 }).lean()) as any[];
  return new Set(rows.filter((r) => !/other\s+than\s+financial/i.test(String(r.title))).map((r) => String(r.symbol)));
}

async function saveDoc(key: string, data: unknown, note: string): Promise<void> {
  await FeedSnapshotModel.updateOne({ key }, { $set: { key, data, status: "ok", note: note.slice(0, 160), updatedAt: new Date() } }, { upsert: true });
}

async function tenthOfBook(userId: string): Promise<number> {
  const book = await runAsUser(userId, () => getBookFigures()).catch(() => null);
  const worth = Number(book?.netWorth) || 0;
  return Math.max(10_000, Math.round((worth * SWING.capitalPct) / 100 / 1000) * 1000);
}

const running = new Map<string, Promise<void>>();

// Brings one user's paper book up to the latest closing file: each new day's
// fills, stops, exits and next-session buys, then the scan the page and the
// evening message read. Nothing to do when it is already there.
export async function ensureSwingDay(userId: string): Promise<void> {
  if (!userId || userId.startsWith("__")) return;
  const busy = running.get(userId);
  if (busy) return busy;
  const job = (async () => {
    await connectDb();
    const latest = await latestSheetDay();
    if (!latest) return;
    const st = (await FeedSnapshotModel.findOne({ key: STATE(userId) }).lean()) as any;
    let state: State | null = st?.data ?? null;
    if (state && state.lastDay >= latest) return;
    const { series, index } = await loadSeries(false);
    const bySym = new Map(series.map((s) => [s.symbol, s]));
    if (!state) {
      // A new book starts on the latest close: its first buys are for the next session.
      const capital = await tenthOfBook(userId);
      state = { book: emptyBook(capital), lastDay: addDays(latest, -1), capitalSetOn: latest, startedOn: latest };
    }
    const days = index.dates.filter((d) => d > state!.lastDay && d <= latest).slice(-10);
    let events: DayEvent[] = [];
    let signals: Signal[] = [];
    for (const day of days) {
      if (day >= addDays(state.capitalSetOn, 365)) {
        state.book = { ...state.book, capital: await tenthOfBook(userId) };
        state.capitalSetOn = day;
      }
      const m = market(index, day);
      const bar = (sym: string) => {
        const s = bySym.get(sym);
        const i = s?.at.get(day);
        return s && i != null ? { s, i } : null;
      };
      signals = [];
      if (m) for (const s of series) {
        const i = s.at.get(day);
        if (i == null) continue;
        const sg = signalAt(s, i, m.ret);
        if (sg) signals.push(sg);
      }
      const board = await boardAheadSet(day);
      const r = stepDay(state.book, { day, bar, signals, marketOn: !!m?.on, boardAhead: (sym) => board.has(sym) });
      state.book = r.book;
      events = r.events;
      state.lastDay = day;
    }
    const day = state.lastDay;
    const m = market(index, day);
    const closeOf = (sym: string) => {
      const s = bySym.get(sym);
      const i = s?.at.get(day);
      return s && i != null ? s.bars[i].close : null;
    };
    const equity = equityOf(state.book, closeOf);
    const ddPct = state.book.peak > 0 ? Math.max(0, ((state.book.peak - equity) / state.book.peak) * 100) : 0;
    const riskPct = riskPctOf(state.book, ddPct);
    const pendingSyms = new Set(state.book.pending.map((p) => p.symbol));
    const sigBy = new Map(signals.map((s) => [s.symbol, s]));
    const buys: SwingBuy[] = state.book.pending.map((p) => {
      const sg = sigBy.get(p.symbol);
      const ref = sg?.close ?? p.limit;
      return { symbol: p.symbol, sector: p.sector, close: sg?.close ?? 0, limit: p.limit, stop: p.stop, stopPct: sg?.stopPct ?? 0, tp1: targetsOf(ref, p.stop).tp1, ma20: sg?.ma20 ?? 0, volX: sg?.volX ?? 0, shares: p.shares, riskRs: Math.round(p.shares * (ref - p.stop)), cost: Math.round(p.shares * ref), rs: sg?.rs ?? 0, pullbackDays: sg?.pullbackDays ?? 0 };
    });
    const blocked = state.book.halted ? "stopped for a review" : state.book.pauseUntil && state.book.pauseUntil > day ? `paused until ${state.book.pauseUntil}` : state.book.noNewUntil && state.book.noNewUntil > day ? `no new trades until ${state.book.noNewUntil}` : null;
    const passed: SwingPass[] = signals.filter((s) => !pendingSyms.has(s.symbol)).map((s) => ({ symbol: s.symbol, close: s.close, stop: s.stop, why: s.skip ?? (!m?.on ? "market filter off" : blocked ?? (state!.book.open.some((o) => o.symbol === s.symbol) ? "held already" : "4 open or 2 in its sector")) }));
    const watch: Watch[] = [];
    if (m) for (const s of series) {
      const i = s.at.get(day);
      if (i == null || sigBy.has(s.symbol)) continue;
      const w = watchAt(s, i, m.ret);
      if (w) watch.push(w);
    }
    watch.sort((a, b) => b.rs - a.rs);
    const scan: SwingScan = {
      day,
      market: m ? { on: m.on, close: m.close, ma: Math.round(m.ma) } : null,
      capital: state.book.capital,
      equity: Math.round(equity),
      ddPct: Math.round(ddPct * 10) / 10,
      riskPct,
      riskRs: Math.round((state.book.capital * riskPct) / 100),
      buys,
      passed,
      watch: watch.slice(0, 12),
      open: state.book.open.map((o) => {
        const c = closeOf(o.symbol) ?? o.entry;
        const s = bySym.get(o.symbol);
        const i = s?.at.get(day);
        const ma = s && i != null && s.sma20[i] > 0 ? Math.round(s.sma20[i] * 100) / 100 : null;
        return { ...o, close: c, r: Math.round(((c - o.entry) / (o.entry - o.initialStop)) * 100) / 100, tp1: targetsOf(o.entry, o.initialStop).tp1, ma20: ma };
      }),
      events,
      breaker: blocked ?? (ddPct >= SWING.ddHalvePct ? `${ddPct.toFixed(1)}% below the peak: risk halved` : null),
      universe: series.length,
    };
    await saveDoc(STATE(userId), state, `${day}: ${state.book.open.length} open, ${state.book.closed.length} closed`);
    await saveDoc(SCAN(userId), scan, `${day}: ${buys.length} to buy, ${watch.length} to watch`);
  })().finally(() => running.delete(userId));
  running.set(userId, job);
  return job;
}

// The rules over the past, once a week: ten years and more where the KSE-100
// series reaches, the last three years apart.
export async function ensureSwingBacktest(force = false): Promise<void> {
  await connectDb();
  const doc: any = await FeedSnapshotModel.findOne({ key: BACKTEST }, { updatedAt: 1 }).lean();
  if (!force && doc?.updatedAt && Date.now() - new Date(doc.updatedAt).getTime() < 7 * 86400000) return;
  const { series, index, cal, indexFrom, standIn, realFrom } = await loadSeries(true);
  const to = index.dates[index.dates.length - 1];
  const from = index.dates[Math.min(index.dates.length - 1, SWING.marketMa + 10)];
  const bt: Backtest = backtest(series, index, { from: from < "2012-01-01" ? "2012-01-01" : from, to, capital: 500_000 });
  await saveDoc(BACKTEST, { ...bt, trades: bt.trades.slice(-40), tradeCount: bt.trades.length, cal, indexFrom, standIn, realFrom, names: series.length }, `${bt.from} to ${bt.to}: ${bt.trades.length} trades`);
}

export type SwingBoard = {
  scan: SwingScan | null;
  stats: Stats;
  closed: Book["closed"];
  startedOn: string | null;
  taken: number;
  backtest: (Backtest & { tradeCount: number; cal: { up: number; down: number; samples: number }; indexFrom: string | null; standIn?: string | null; realFrom?: string | null; names: number }) | null;
};

export async function getSwingBoard(userId: string): Promise<SwingBoard> {
  await ensureSwingDay(userId).catch(() => {});
  const [st, sc, bt] = (await Promise.all([FeedSnapshotModel.findOne({ key: STATE(userId) }).lean(), FeedSnapshotModel.findOne({ key: SCAN(userId) }).lean(), FeedSnapshotModel.findOne({ key: BACKTEST }).lean()])) as any[];
  const state: State | null = st?.data ?? null;
  return { scan: sc?.data ?? null, stats: stats(state?.book.closed ?? []), closed: [...(state?.book.closed ?? [])].reverse().slice(0, 30), startedOn: state?.startedOn ?? null, taken: state?.book.taken ?? 0, backtest: bt?.data ?? null };
}

// The shares the swing books hold or will buy: the nightly read takes their
// company pages, so a board meeting notice is seen in time.
export async function swingSymbols(): Promise<string[]> {
  await connectDb();
  const docs = (await FeedSnapshotModel.find({ key: /^swing:state:/ }, { "data.book.open.symbol": 1, "data.book.pending.symbol": 1 }).lean()) as any[];
  return [...new Set(docs.flatMap((d) => [...(d.data?.book?.open ?? []), ...(d.data?.book?.pending ?? [])].map((x: any) => String(x.symbol))))];
}

const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

// The evening line for the alerts job: from 6 pm in Karachi once the day's
// closing file is in, what to buy at the next open, what to sell, what
// happened today and what to watch.
export async function swingAlerts(userId: string, now = Date.now(), check = false): Promise<Array<{ key: string; message: string }>> {
  if (!check && new Date(now + 5 * 3600_000).getUTCHours() < 18) return [];
  await ensureSwingDay(userId);
  await ensureSwingBacktest().catch(() => {});
  const sc: any = await FeedSnapshotModel.findOne({ key: SCAN(userId) }).lean();
  const scan: SwingScan | null = sc?.data ?? null;
  // Only the latest close: today's on a trading day, else the last one, so a
  // late file never sends yesterday's buys for a session already gone.
  const nowDay = pkToday();
  const holidays = await marketHolidays().catch(() => new Set<string>());
  const due = isWeekday(nowDay) && !holidays.has(nowDay) ? nowDay : lastTradingDay(nowDay, holidays);
  if (!scan || (!check && scan.day !== due)) return [];
  const lines: string[] = [];
  lines.push(`📈 <b>Swing</b> ${dayLabel(scan.day)}: ${scan.market ? (scan.market.on ? "market filter on" : "market filter off, no new buys") : "no index close"}${scan.breaker ? `, ${scan.breaker}` : ""}.`);
  if (scan.buys.length) {
    lines.push(`Buy next session, limit order, none if it opens higher:`);
    for (const b of scan.buys) lines.push(`• ${b.symbol} at or under ${money(b.limit)}, ${b.shares} shares, risk Rs ${b.riskRs.toLocaleString()}. Stop ${money(b.stop)} sells all. TP1 ${money(b.tp1)} sells half, stop to entry. TP2 sells the rest after a close below the 20-day (${money(b.ma20)} now).`);
  }
  const sells = scan.open.filter((o) => o.exitNext);
  if (sells.length) lines.push(`Sell at the open: ${sells.map((o) => `${o.symbol} (${o.exitNext})`).join(", ")}.`);
  const held = scan.open.filter((o) => !o.exitNext);
  if (held.length) lines.push(`Holding: ${held.map((o) => `${o.symbol} ${o.left} (${o.r >= 0 ? "+" : ""}${o.r}R), stop ${money(o.stop)}, ${o.partial ? `TP2 on a close below ${o.ma20 != null ? money(o.ma20) : "the 20-day"}` : `TP1 ${money(o.tp1)}`}`).join("; ")}.`);
  const today = scan.events.filter((e) => e.kind !== "signal" && e.symbol);
  if (today.length) lines.push(`Today: ${today.map((e) => `${e.symbol} ${e.text}`).join("; ")}.`);
  if (scan.watch.length) lines.push(`Watch: ${scan.watch.slice(0, 5).map((w) => `${w.symbol} over ${money(w.trigger)} on ${compact(w.volNeed)} shares`).join(", ")}.`);
  lines.push(`Paper book: ${scan.open.length} open, risk ${scan.riskPct}% (Rs ${scan.riskRs.toLocaleString()}) a trade. ${appOrigin()}/swing-trades`);
  return [{ key: `swing:${scan.day}`, message: lines.join("\n") }];
}
