// The swing rulebook (the user's, 27 Nov 2026) as pure functions, so
// scripts/test-swing.ts runs them and the paper book and the backtest share
// one engine.
//
// A trade risks R: the rupees lost if the stop is hit. Capital is a tenth of
// the book, fixed in rupees, never topped up after losses and resized once a
// year. Universe: KSE-100 shares above Rs 20 trading over Rs 100 million a
// day. New buys only while the KSE-100 is above its 200-day average. Setup: a
// share above a rising 50-day average, the 50-day above the 200-day, beating
// the index over three months, then a 3 to 10 day pullback toward the 20-day
// on lighter volume. Entry: the first close above the previous day's high;
// buy next session with a limit order, skipped if it opens more than 2%
// higher. Stop: below the pullback low and at least 1.5 times the 14-day ATR
// from entry; more than 8% away, no trade. Size: risk 0.5% of capital for the
// first 30 trades, then 1%; at most a quarter of capital in one share. Exits:
// half at +2R with the stop moved to entry, the rest on a close below the
// 20-day; out after 10 sessions under +0.5R; out before a results board
// meeting unless above +1R. At most 4 positions, 2 a sector, never added to.
// Breakers: three losses in a row pause a week; 6% below the peak halves the
// risk; 10% means a month without new trades; 20% stops it for a review.

export const SWING = {
  capitalPct: 10,
  minPrice: 20,
  minTurnover: 100_000_000,
  marketMa: 200,
  fastMa: 20,
  trendMa: 50,
  longMa: 200,
  risingOver: 5,
  rsDays: 63,
  pullbackMin: 3,
  pullbackMax: 10,
  nearMaPct: 2,
  stopBufferPct: 0.2,
  gapSkipPct: 2,
  atrDays: 14,
  atrMult: 1.5,
  maxStopPct: 8,
  riskPctFirst: 0.5,
  riskPctAfter: 1,
  firstTrades: 30,
  maxSharePct: 25,
  partialR: 2,
  timeStopSessions: 10,
  timeStopR: 0.5,
  boardKeepR: 1,
  maxPositions: 4,
  maxPerSector: 2,
  lossesToPause: 3,
  pauseDays: 7,
  ddHalvePct: 6,
  ddPaperPct: 10,
  paperDays: 30,
  ddStopPct: 20,
  costRoundTripPct: 0.5,
} as const;

export type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };

const round2 = (v: number) => Math.round(v * 100) / 100;
const DAY_MS = 86400000;
export const addDays = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);

// A moving average of the last n values, NaN until there are n.
export function sma(values: number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// The average true range over n sessions.
export function atr(bars: Bar[], n: number): number[] {
  const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
  return sma(tr, n);
}

export type Series = {
  symbol: string;
  sector: string;
  bars: Bar[];
  at: Map<string, number>;
  sma20: number[];
  sma50: number[];
  sma200: number[];
  atr: number[];
  turnover: number[]; // rupees a day, 20-day average
  vol20: number[];
};

export function prepare(symbol: string, sector: string, bars: Bar[]): Series {
  const closes = bars.map((b) => b.close);
  return {
    symbol,
    sector,
    bars,
    at: new Map(bars.map((b, i) => [b.date, i])),
    sma20: sma(closes, SWING.fastMa),
    sma50: sma(closes, SWING.trendMa),
    sma200: sma(closes, SWING.longMa),
    atr: atr(bars, SWING.atrDays),
    turnover: sma(bars.map((b) => b.close * b.volume), 20),
    vol20: sma(bars.map((b) => b.volume), 20),
  };
}

export type IndexSeries = { dates: string[]; close: number[]; sma200: number[]; at: Map<string, number> };

export function prepareIndex(points: Array<{ date: string; close: number }>): IndexSeries {
  const close = points.map((p) => p.close);
  return { dates: points.map((p) => p.date), close, sma200: sma(close, SWING.marketMa), at: new Map(points.map((p, i) => [p.date, i])) };
}

// The market filter on a day: the KSE-100 against its 200-day average.
export function market(ix: IndexSeries, day: string): { on: boolean; close: number; ma: number; ret: number | null } | null {
  const i = ix.at.get(day);
  if (i == null || !(ix.sma200[i] > 0)) return null;
  return { on: ix.close[i] > ix.sma200[i], close: ix.close[i], ma: ix.sma200[i], ret: i >= SWING.rsDays ? ix.close[i] / ix.close[i - SWING.rsDays] - 1 : null };
}

// A pullback ending at `end`: the highest high of the last 11 sessions, 3 to
// 10 sessions back, closes since below it, the low reaching within 2% of the
// 20-day, on less volume than the 20 sessions before the high.
export function pullbackAt(s: Series, end: number): { high: number; days: number; low: number } | null {
  if (end < SWING.pullbackMax + 21) return null;
  let j = end;
  for (let k = end; k >= end - SWING.pullbackMax; k--) if (s.bars[k].high > s.bars[j].high) j = k;
  const days = end - j;
  if (days < SWING.pullbackMin || days > SWING.pullbackMax) return null;
  if (!(s.bars[end].close < s.bars[j].close)) return null;
  let low = Infinity, vol = 0;
  for (let k = j + 1; k <= end; k++) {
    low = Math.min(low, s.bars[k].low);
    vol += s.bars[k].volume;
  }
  if (!(low <= s.sma20[end] * (1 + SWING.nearMaPct / 100))) return null;
  if (!(vol / days < s.vol20[j])) return null;
  return { high: j, days, low };
}

function trendOk(s: Series, i: number, indexRet: number | null): boolean {
  const c = s.bars[i].close;
  if (!(s.sma200[i] > 0) || i < SWING.rsDays) return false;
  if (c < SWING.minPrice || !(s.turnover[i] >= SWING.minTurnover)) return false;
  if (!(c > s.sma50[i] && s.sma50[i] > s.sma50[i - SWING.risingOver] && s.sma50[i] > s.sma200[i])) return false;
  const rs = c / s.bars[i - SWING.rsDays].close - 1;
  return indexRet == null ? false : rs > indexRet;
}

export type Signal = {
  symbol: string;
  sector: string;
  date: string;
  close: number;
  limit: number; // buy next session at or below; it opened higher, no trade
  stop: number;
  stopPct: number;
  pullbackDays: number;
  pullbackLow: number;
  ma20: number;
  atr: number;
  rs: number; // three-month return less the index's, in points
  turnover: number;
  skip?: string;
};

// A buy signal on day i: the setup held through yesterday's pullback and
// today closed above yesterday's high.
export function signalAt(s: Series, i: number, indexRet: number | null): Signal | null {
  if (i < 1 || !trendOk(s, i, indexRet)) return null;
  const pb = pullbackAt(s, i - 1);
  if (!pb) return null;
  const b = s.bars[i];
  if (!(b.close > s.bars[i - 1].high)) return null;
  const below = pb.low * (1 - SWING.stopBufferPct / 100);
  const stop = round2(Math.min(below, b.close - SWING.atrMult * s.atr[i]));
  const stopPct = ((b.close - stop) / b.close) * 100;
  const rs = (b.close / s.bars[i - SWING.rsDays].close - 1 - (indexRet ?? 0)) * 100;
  return {
    symbol: s.symbol,
    sector: s.sector,
    date: b.date,
    close: b.close,
    limit: round2(b.close * (1 + SWING.gapSkipPct / 100)),
    stop,
    stopPct: round2(stopPct),
    pullbackDays: pb.days,
    pullbackLow: pb.low,
    ma20: round2(s.sma20[i]),
    atr: round2(s.atr[i]),
    rs: round2(rs),
    turnover: Math.round(s.turnover[i]),
    ...(stopPct > SWING.maxStopPct ? { skip: `stop ${stopPct.toFixed(1)}% away` } : {}),
  };
}

export type Watch = { symbol: string; sector: string; close: number; trigger: number; pullbackDays: number; ma20: number; rs: number };

// A setup still forming on day i: in a valid pullback now, a buy signal if
// tomorrow closes above today's high.
export function watchAt(s: Series, i: number, indexRet: number | null): Watch | null {
  if (!trendOk(s, i, indexRet)) return null;
  const pb = pullbackAt(s, i);
  if (!pb) return null;
  const b = s.bars[i];
  return { symbol: s.symbol, sector: s.sector, close: b.close, trigger: b.high, pullbackDays: pb.days, ma20: round2(s.sma20[i]), rs: round2((b.close / s.bars[i - SWING.rsDays].close - 1 - (indexRet ?? 0)) * 100) };
}

// Shares for a trade: the rupees at risk over the risk a share, no more than a
// quarter of capital in the share.
export function sizeTrade(capital: number, riskPct: number, entry: number, stop: number): { shares: number; riskRs: number; cost: number } {
  const per = entry - stop;
  if (!(per > 0) || !(entry > 0)) return { shares: 0, riskRs: 0, cost: 0 };
  const byRisk = Math.floor((capital * riskPct) / 100 / per);
  const byCap = Math.floor((capital * SWING.maxSharePct) / 100 / entry);
  const shares = Math.max(0, Math.min(byRisk, byCap));
  return { shares, riskRs: round2(shares * per), cost: round2(shares * entry) };
}

export type Pending = { symbol: string; sector: string; signalDate: string; limit: number; stop: number; shares: number };
export type Open = {
  symbol: string;
  sector: string;
  signalDate: string;
  entryDate: string;
  entry: number;
  stop: number;
  initialStop: number;
  shares: number;
  left: number;
  partial: boolean;
  sessions: number;
  realized: number; // rupees already taken, costs off
  exitNext?: string; // sell the rest at the next open, and why
};
export type Closed = { symbol: string; sector: string; entryDate: string; exitDate: string; entry: number; exit: number; shares: number; r: number; pnl: number; reason: string; sessions: number };

export type Book = {
  start: number; // the rupees the account began with
  capital: number; // what trades are sized on: fixed, resized once a year
  taken: number; // trades entered, for the 0.5% then 1% risk
  pending: Pending[];
  open: Open[];
  closed: Closed[];
  peak: number;
  pauseUntil?: string;
  noNewUntil?: string; // the month of paper after a 10% fall
  halted?: string; // 20% below the peak: stopped for a review
};

export const emptyBook = (capital: number): Book => ({ start: capital, capital, taken: 0, pending: [], open: [], closed: [], peak: capital });

export type DayEvent = { kind: "filled" | "missed" | "stopped" | "half" | "sold" | "signal" | "breaker"; symbol?: string; price?: number; shares?: number; text: string };

export type DayInput = {
  day: string;
  bar: (symbol: string) => { s: Series; i: number } | null;
  signals: Signal[];
  marketOn: boolean;
  boardAhead: (symbol: string) => boolean;
};

const costOf = (rs: number) => (rs * SWING.costRoundTripPct) / 200;

export function equityOf(book: Book, close: (symbol: string) => number | null): number {
  let v = book.start + book.closed.reduce((t, c) => t + c.pnl, 0);
  for (const o of book.open) {
    const c = close(o.symbol) ?? o.entry;
    v += o.realized + o.left * c - o.shares * o.entry - costOf(o.shares * o.entry);
  }
  return v;
}

export function riskPctOf(book: Book, ddPct: number): number {
  const base = book.taken < SWING.firstTrades ? SWING.riskPctFirst : SWING.riskPctAfter;
  return ddPct >= SWING.ddHalvePct ? base / 2 : base;
}

// One trading day: yesterday's exits and fills at the open, stops and the +2R
// half through the day, then the close's exits, breakers and new buys for the
// next session. Returns a new book.
export function stepDay(prev: Book, input: DayInput): { book: Book; events: DayEvent[] } {
  const book: Book = { ...prev, pending: [], open: prev.open.map((o) => ({ ...o })), closed: [...prev.closed] };
  const events: DayEvent[] = [];
  const close = (o: Open, price: number, reason: string, day: string) => {
    const proceeds = o.left * price;
    const pnl = round2(o.realized + proceeds - costOf(proceeds) - o.shares * o.entry - costOf(o.shares * o.entry));
    const riskRs = o.shares * (o.entry - o.initialStop);
    book.closed.push({ symbol: o.symbol, sector: o.sector, entryDate: o.entryDate, exitDate: day, entry: o.entry, exit: round2(price), shares: o.shares, r: riskRs > 0 ? round2(pnl / riskRs) : 0, pnl, reason, sessions: o.sessions });
    o.left = 0;
  };
  // 1. Exits decided at yesterday's close go at today's open.
  for (const o of book.open) {
    if (!o.exitNext) continue;
    const x = input.bar(o.symbol);
    if (!x) continue;
    const price = x.s.bars[x.i].open;
    events.push({ kind: "sold", symbol: o.symbol, price, shares: o.left, text: o.exitNext });
    close(o, price, o.exitNext, input.day);
  }
  book.open = book.open.filter((o) => o.left > 0);
  // 2. Yesterday's signals fill at the open, or are missed.
  for (const p of prev.pending) {
    const x = input.bar(p.symbol);
    if (!x) {
      events.push({ kind: "missed", symbol: p.symbol, text: "no trading" });
      continue;
    }
    const open = x.s.bars[x.i].open;
    if (open > p.limit) events.push({ kind: "missed", symbol: p.symbol, price: open, text: `opened above ${p.limit}` });
    else if (open <= p.stop) events.push({ kind: "missed", symbol: p.symbol, price: open, text: `opened below the stop ${p.stop}` });
    else {
      book.open.push({ symbol: p.symbol, sector: p.sector, signalDate: p.signalDate, entryDate: input.day, entry: open, stop: p.stop, initialStop: p.stop, shares: p.shares, left: p.shares, partial: false, sessions: 0, realized: 0 });
      book.taken += 1;
      events.push({ kind: "filled", symbol: p.symbol, price: open, shares: p.shares, text: `bought ${p.shares} at ${open}` });
    }
  }
  // 3. Through the day: the stop first, then the +2R half.
  for (const o of book.open) {
    const x = input.bar(o.symbol);
    if (!x) continue;
    const b = x.s.bars[x.i];
    const r0 = o.entry - o.initialStop;
    if (b.low <= o.stop) {
      const price = Math.min(b.open, o.stop);
      events.push({ kind: "stopped", symbol: o.symbol, price, shares: o.left, text: o.partial ? "stop at entry" : "stop" });
      close(o, price, o.partial ? "stop at entry" : "stop", input.day);
      continue;
    }
    const target = o.entry + SWING.partialR * r0;
    if (!o.partial && b.high >= target && o.left >= 2) {
      const half = Math.floor(o.left / 2);
      const price = Math.max(b.open, target);
      o.realized += half * price - costOf(half * price);
      o.left -= half;
      o.partial = true;
      o.stop = o.entry;
      events.push({ kind: "half", symbol: o.symbol, price: round2(price), shares: half, text: `sold ${half} at +${SWING.partialR}R, stop to entry` });
    }
  }
  book.open = book.open.filter((o) => o.left > 0);
  // 4. At the close: the exits for tomorrow's open.
  for (const o of book.open) {
    const x = input.bar(o.symbol);
    if (!x) continue;
    o.sessions += 1;
    o.exitNext = undefined;
    const c = x.s.bars[x.i].close;
    const r = (c - o.entry) / (o.entry - o.initialStop);
    if (o.partial && c < x.s.sma20[x.i]) o.exitNext = "closed below its 20-day";
    else if (o.sessions >= SWING.timeStopSessions && r < SWING.timeStopR) o.exitNext = `${SWING.timeStopSessions} sessions under +${SWING.timeStopR}R`;
    else if (r < SWING.boardKeepR && input.boardAhead(o.symbol)) o.exitNext = "results board meeting ahead";
  }
  // 5. Breakers.
  const closeOf = (sym: string) => {
    const x = input.bar(sym);
    return x ? x.s.bars[x.i].close : null;
  };
  const equity = equityOf(book, closeOf);
  book.peak = Math.max(book.peak, equity);
  const dd = book.peak > 0 ? ((book.peak - equity) / book.peak) * 100 : 0;
  const last = book.closed.slice(-SWING.lossesToPause);
  const lostRun = last.length === SWING.lossesToPause && last.every((c) => c.pnl < 0);
  if (lostRun && last[last.length - 1].exitDate === input.day) {
    book.pauseUntil = addDays(input.day, SWING.pauseDays);
    events.push({ kind: "breaker", text: `${SWING.lossesToPause} losses in a row: no new buys until ${book.pauseUntil}` });
  }
  if (dd >= SWING.ddStopPct && !book.halted) {
    book.halted = input.day;
    events.push({ kind: "breaker", text: `${dd.toFixed(1)}% below the peak: stopped for a review` });
  } else if (dd >= SWING.ddPaperPct && !(book.noNewUntil && book.noNewUntil > input.day)) {
    book.noNewUntil = addDays(input.day, SWING.paperDays);
    events.push({ kind: "breaker", text: `${dd.toFixed(1)}% below the peak: a month of paper, no new trades until ${book.noNewUntil}` });
  }
  // 6. New buys for the next session.
  const blocked = book.halted || (book.pauseUntil && book.pauseUntil > input.day) || (book.noNewUntil && book.noNewUntil > input.day);
  if (input.marketOn && !blocked) {
    const riskPct = riskPctOf(book, dd);
    const taken = new Set([...book.open.map((o) => o.symbol), ...book.pending.map((p) => p.symbol)]);
    const sectorCount = (sec: string) => book.open.filter((o) => o.sector === sec).length + book.pending.filter((p) => p.sector === sec).length;
    for (const sg of [...input.signals].filter((x) => !x.skip).sort((a, b) => b.rs - a.rs)) {
      if (book.open.length + book.pending.length >= SWING.maxPositions) break;
      if (taken.has(sg.symbol) || sectorCount(sg.sector) >= SWING.maxPerSector) continue;
      const size = sizeTrade(book.capital, riskPct, sg.close, sg.stop);
      if (size.shares < 1) continue;
      book.pending.push({ symbol: sg.symbol, sector: sg.sector, signalDate: input.day, limit: sg.limit, stop: sg.stop, shares: size.shares });
      taken.add(sg.symbol);
      events.push({ kind: "signal", symbol: sg.symbol, price: sg.limit, shares: size.shares, text: `buy ${size.shares} at or under ${sg.limit}, stop ${sg.stop}` });
    }
  }
  return { book, events };
}

export type Stats = { trades: number; wins: number; winRate: number | null; avgWinR: number | null; avgLossR: number | null; expectancyR: number | null; pnl: number };

// Expectancy = win rate times the average win, less the loss rate times the
// average loss, in R.
export function stats(closed: Closed[]): Stats {
  const wins = closed.filter((c) => c.pnl > 0);
  const losses = closed.filter((c) => c.pnl <= 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const n = closed.length;
  const winRate = n ? wins.length / n : null;
  const avgWinR = avg(wins.map((c) => c.r));
  const avgLossR = avg(losses.map((c) => -c.r));
  const expectancyR = n ? (winRate ?? 0) * (avgWinR ?? 0) - (1 - (winRate ?? 0)) * (avgLossR ?? 0) : null;
  return { trades: n, wins: wins.length, winRate, avgWinR: avgWinR == null ? null : round2(avgWinR), avgLossR: avgLossR == null ? null : round2(avgLossR), expectancyR: expectancyR == null ? null : round2(expectancyR), pnl: round2(closed.reduce((t, c) => t + c.pnl, 0)) };
}

export type Backtest = {
  from: string;
  to: string;
  holdoutFrom: string;
  capital: number;
  end: number;
  cagrPct: number | null;
  maxDdPct: number;
  inSample: Stats;
  holdout: Stats;
  byYear: Array<{ year: string; trades: number; expectancyR: number | null; returnPct: number }>;
  equity: Array<{ date: string; value: number }>;
  halted: string | null;
  trades: Closed[];
};

// The rules run day by day over the past: signals at the close, fills at the
// next open, 0.5% a round trip, capital resized to the account once a year.
// The last three years are reported apart, as the unseen test.
export function backtest(series: Series[], ix: IndexSeries, o: { from: string; to: string; capital: number }): Backtest {
  const holdoutFrom = addDays(o.to, -3 * 365);
  let book = emptyBook(o.capital);
  let resizeOn = addDays(o.from, 365);
  const equity: Array<{ date: string; value: number }> = [];
  let peak = o.capital, maxDd = 0;
  const bySym = new Map(series.map((s) => [s.symbol, s]));
  for (const day of ix.dates) {
    if (day < o.from || day > o.to) continue;
    const m = market(ix, day);
    if (!m) continue;
    const bar = (sym: string) => {
      const s = bySym.get(sym);
      const i = s?.at.get(day);
      return s && i != null ? { s, i } : null;
    };
    const signals: Signal[] = [];
    if (m.on) for (const s of series) {
      const i = s.at.get(day);
      if (i == null) continue;
      const sg = signalAt(s, i, m.ret);
      if (sg) signals.push(sg);
    }
    book = stepDay(book, { day, bar, signals, marketOn: m.on, boardAhead: () => false }).book;
    const closeOf = (sym: string) => {
      const x = bar(sym);
      return x ? x.s.bars[x.i].close : null;
    };
    const value = equityOf(book, closeOf);
    if (day >= resizeOn) {
      book = { ...book, capital: Math.max(0, Math.round(value)) };
      resizeOn = addDays(resizeOn, 365);
    }
    equity.push({ date: day, value: Math.round(value) });
    peak = Math.max(peak, value);
    maxDd = Math.max(maxDd, peak > 0 ? ((peak - value) / peak) * 100 : 0);
  }
  const end = equity.length ? equity[equity.length - 1].value : o.capital;
  const years = equity.length > 1 ? (Date.parse(equity[equity.length - 1].date) - Date.parse(equity[0].date)) / (365.25 * DAY_MS) : 0;
  const byYearMap = new Map<string, Closed[]>();
  for (const c of book.closed) (byYearMap.get(c.exitDate.slice(0, 4)) ?? byYearMap.set(c.exitDate.slice(0, 4), []).get(c.exitDate.slice(0, 4))!).push(c);
  const yearEnd = new Map<string, number>();
  for (const e of equity) yearEnd.set(e.date.slice(0, 4), e.value);
  let prevEnd = o.capital;
  const byYear = [...yearEnd.entries()].map(([year, v]) => {
    const row = { year, trades: byYearMap.get(year)?.length ?? 0, expectancyR: stats(byYearMap.get(year) ?? []).expectancyR, returnPct: round2((v / prevEnd - 1) * 100) };
    prevEnd = v;
    return row;
  });
  return {
    from: o.from,
    to: o.to,
    holdoutFrom,
    capital: o.capital,
    end,
    cagrPct: years > 0.5 ? round2((Math.pow(end / o.capital, 1 / years) - 1) * 100) : null,
    maxDdPct: round2(maxDd),
    inSample: stats(book.closed.filter((c) => c.exitDate < holdoutFrom)),
    holdout: stats(book.closed.filter((c) => c.exitDate >= holdoutFrom)),
    byYear,
    equity: equity.filter((_, k) => k % 5 === 0 || k === equity.length - 1),
    halted: book.halted ?? null,
    trades: book.closed,
  };
}
