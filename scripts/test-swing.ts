// The swing rulebook (lib/calculations/swing): the setup, the stop, the
// size, each exit, the limits and the breakers.
//
//   npx tsx scripts/test-swing.ts

import { addDays, atr, backtest, emptyBook, equalWeightIndex, market, prepare, prepareIndex, riskPctOf, signalAt, sizeTrade, sma, spliceIndex, stats, stepDay, targetsOf, watchAt, type Bar, type Book, type Closed, type Series } from "../lib/calculations/swing";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, got?: unknown) {
  if (cond) { pass++; console.log("PASS ", name, got ?? ""); }
  else { fail++; console.log("FAIL ", name, got ?? ""); }
}
const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;

check("a moving average", JSON.stringify(sma([1, 2, 3, 4], 2).slice(1)) === "[1.5,2.5,3.5]");
const flat: Bar[] = [0, 1, 2].map((k) => ({ date: `2026-01-0${k + 1}`, open: 10, high: 11, low: 9, close: 10, volume: 1 }));
check("true range averages high less low", near(atr(flat, 2)[2], 2));

// A share trending up, then a five-day pullback to its 20-day on light
// volume, then a close above the day before's high on heavy volume.
const days: string[] = [];
let d = "2025-01-01";
while (days.length < 300) {
  const w = new Date(d + "T00:00:00Z").getUTCDay();
  if (w !== 0 && w !== 6) days.push(d);
  d = addDays(d, 1);
}
function trendBars(n: number, pullAt: number, start = 100, upVolume = 3_200_000): Bar[] {
  const out: Bar[] = [];
  let c = start;
  for (let k = 0; k < n; k++) {
    const prev = c;
    if (k < pullAt) c = c * 1.004;
    else if (k < pullAt + 5) c = c * 0.993;
    else c = c * 1.012;
    const light = k >= pullAt && k < pullAt + 5;
    out.push({ date: days[k], open: prev, high: Math.max(prev, c) * 1.004, low: Math.min(prev, c) * 0.996, close: c, volume: light ? 1_200_000 : k === pullAt + 5 ? upVolume : 2_000_000 });
  }
  return out;
}
const N = 280, PULL = 270;
const s = prepare("AAA", "Banks", trendBars(N, PULL));
const ix = prepareIndex(days.slice(0, N).map((date, k) => ({ date, close: 1000 * Math.pow(1.001, k) })));
const trig = PULL + 5; // the first day back up
const m = market(ix, days[trig]);
check("the market filter is on above the 200-day", !!m && m.on, m);
const w = watchAt(s, trig - 1, m?.ret ?? null);
check("the day before: a setup to watch, the trigger its high", !!w && near(w.trigger, s.bars[trig - 1].high) && w.pullbackDays >= 3 && w.pullbackDays <= 10, w);
check("and the volume it needs: 1.5 times the 20-day", !!w && w.volNeed === Math.ceil(1.5 * s.vol20[trig - 1]), [w?.volNeed, s.vol20[trig - 1]]);
const sg = signalAt(s, trig, m?.ret ?? null);
check("the close above the day before's high is a buy", !!sg && sg.pullbackDays >= 3 && sg.pullbackDays <= 10 && !sg.skip && sg.volX >= 1.5, sg);
const quiet = prepare("QUIET", "Banks", trendBars(N, PULL, 100, 2_000_000));
check("the same close on ordinary volume is no buy", signalAt(quiet, trig, m?.ret ?? null) === null);
if (sg) {
  check("the limit is 2% over the close", near(sg.limit, Math.round(s.bars[trig].close * 1.02 * 100) / 100));
  const pbLow = Math.min(...s.bars.slice(PULL, trig).map((b) => b.low));
  check("the stop sits below the pullback low", sg.stop < pbLow);
  check("and at least 1.5 ATR under the entry", sg.close - sg.stop >= 1.5 * s.atr[trig] - 0.01, [sg.close - sg.stop, 1.5 * s.atr[trig]]);
}
check("no signal while still falling", signalAt(s, trig - 1, m?.ret ?? null) === null);
check("no signal when the index did better", signalAt(s, trig, 10) === null);
const wide = prepare("WIDE", "Banks", trendBars(N, PULL).map((b, k) => (k === PULL + 2 ? { ...b, low: b.low * 0.85 } : b)));
const sgWide = signalAt(wide, trig, m?.ret ?? null);
check("a stop more than 8% away is no trade", !!sgWide && !!sgWide.skip, sgWide?.skip);

check("the rulebook's example: Rs 500,000 at 1%, 200 and 186 is 357 shares", sizeTrade(500_000, 1, 200, 186).shares === 357);
check("never more than a quarter of capital in one share", sizeTrade(500_000, 1, 200, 199.5).shares === 625);

// The day-by-day book on made-up bars.
function series(symbol: string, sector: string, rows: Array<[number, number, number, number]>): Series {
  const pad: Bar[] = Array.from({ length: 30 }, (_, k) => ({ date: addDays("2026-01-01", k), open: 105, high: 105, low: 105, close: 105, volume: 1 }));
  return prepare(symbol, sector, [...pad, ...rows.map(([o, h, l, c], k) => ({ date: addDays("2026-02-01", k), open: o, high: h, low: l, close: c, volume: 1 }))]);
}
const day = (k: number) => addDays("2026-02-01", k);
const run = (book: Book, sers: Series[], k: number, extra: Partial<{ signals: any[]; marketOn: boolean; board: string[] }> = {}) => {
  const by = new Map(sers.map((x) => [x.symbol, x]));
  return stepDay(book, {
    day: day(k),
    bar: (sym) => {
      const x = by.get(sym);
      const i = x?.at.get(day(k));
      return x && i != null ? { s: x, i } : null;
    },
    signals: extra.signals ?? [],
    marketOn: extra.marketOn ?? true,
    boardAhead: (sym) => (extra.board ?? []).includes(sym),
  });
};
const pend = (symbol: string, limit = 102, stop = 95, shares = 100, sector = "Banks") => ({ symbol, sector, signalDate: day(0), limit, stop, shares });

let b0: Book = { ...emptyBook(500_000), pending: [pend("BUY")] };
const fillS = series("BUY", "Banks", [[100, 100, 100, 100], [101, 103, 100, 102]]);
let r = run(b0, [fillS], 1);
check("a signal fills at the open under its limit", r.book.open.length === 1 && r.book.open[0].entry === 101 && r.book.taken === 1, r.events);
b0 = { ...emptyBook(500_000), pending: [pend("GAP")] };
r = run(b0, [series("GAP", "Banks", [[100, 100, 100, 100], [103, 104, 102, 103]])], 1);
check("opening more than 2% higher is no trade", r.book.open.length === 0 && r.events[0].kind === "missed", r.events);

const stopS = series("STP", "Banks", [[100, 100, 100, 100], [100, 101, 99, 100], [99, 99, 94, 95]]);
r = run({ ...emptyBook(500_000), pending: [pend("STP", 102, 95)] }, [stopS], 1);
r = run(r.book, [stopS], 2);
check("the stop sells it, about -1R after costs", r.book.closed.length === 1 && r.book.closed[0].reason === "stop" && near(r.book.closed[0].r, -1, 0.15), r.book.closed[0]);

const winS = series("WIN", "Banks", [[100, 100, 100, 100], [100, 101, 99.5, 100.5], [101, 111, 100, 110], [109, 110, 103, 104], [104, 104.5, 103, 104]]);
r = run({ ...emptyBook(500_000), pending: [pend("WIN", 102, 95)] }, [winS], 1);
r = run(r.book, [winS], 2);
check("+2R sells half and moves the stop to entry", r.book.open[0]?.partial === true && r.book.open[0].left === 50 && r.book.open[0].stop === 100, r.book.open[0]);
r = run(r.book, [winS], 3);
check("the rest goes on a close under the 20-day", r.book.open[0]?.exitNext === "closed below its 20-day" || r.book.closed.length === 1, r.book.open[0] ?? r.book.closed[0]);

check("target 1 is entry plus 2R", targetsOf(100, 95).tp1 === 110 && targetsOf(100, 95).r === 5, targetsOf(100, 95));

const slowRows: Array<[number, number, number, number]> = [[100, 100, 100, 100], [100, 101, 99.5, 100]];
for (let k = 0; k < 11; k++) slowRows.push([100, 100.5, 99.6, 100.2]);
const slow = series("SLW", "Banks", slowRows);
let rb: Book = { ...emptyBook(500_000), pending: [pend("SLW", 102, 95)] };
for (let k = 1; k <= 12; k++) rb = run(rb, [slow], k).book;
check("no time limit: a slow trade stays while over its stop", rb.open.length === 1 && !rb.open[0].exitNext && rb.open[0].sessions === 12, rb.open[0]);
let bb: Book = { ...emptyBook(500_000), pending: [pend("SLW", 102, 95)] };
bb = run(bb, [slow], 1, { board: ["SLW"] }).book;
check("a results meeting ahead under +1R: out", bb.open[0]?.exitNext === "results board meeting ahead", bb.open[0]);

const sigs = ["A1", "A2", "A3", "B1", "C1"].map((sym, k) => ({ symbol: sym, sector: sym.startsWith("A") ? "Banks" : sym === "B1" ? "Cement" : "Oil", date: day(0), close: 100, limit: 102, stop: 95, stopPct: 5, pullbackDays: 4, pullbackLow: 96, ma20: 99, atr: 2, rs: 10 - k, turnover: 2e8, volX: 2 }));
const many = ["A1", "A2", "A3", "B1", "C1"].map((sym) => series(sym, "x", [[100, 100, 100, 100]]));
r = run(emptyBook(500_000), many, 0, { signals: sigs });
check("at most 4 at once, 2 a sector", r.book.pending.length === 4 && r.book.pending.filter((p) => p.sector === "Banks").length === 2, r.book.pending.map((p) => p.symbol));
r = run(emptyBook(500_000), many, 0, { signals: sigs, marketOn: false });
check("no new buys under the market filter", r.book.pending.length === 0);

const loss = (k: number): Closed => ({ symbol: `L${k}`, sector: "x", entryDate: day(0), exitDate: day(0), entry: 100, exit: 95, shares: 10, r: -1, pnl: -50, reason: "stop", sessions: 2 });
r = run({ ...emptyBook(500_000), closed: [loss(1), loss(2), loss(3)] }, many, 0, { signals: sigs });
check("three losses in a row pause new buys for a week", r.book.pauseUntil === addDays(day(0), 7) && r.book.pending.length === 0, r.book.pauseUntil);
check("0.5% for the first 30 trades, then 1%", riskPctOf({ ...emptyBook(1), taken: 29 }, 0) === 0.5 && riskPctOf({ ...emptyBook(1), taken: 30 }, 0) === 1);
check("6% below the peak halves the risk", riskPctOf({ ...emptyBook(1), taken: 30 }, 6) === 0.5);
r = run({ ...emptyBook(500_000), peak: 560_000 }, many, 0, { signals: sigs });
check("10% below the peak: a month with no new trades", !!r.book.noNewUntil && r.book.pending.length === 0, r.book.noNewUntil);
const after = run({ ...r.book, noNewUntil: day(-1) }, many, 0, { signals: sigs });
check("the month over, buys go on although the fall is the same", after.book.pending.length > 0 && after.book.noNewUntil === day(-1), after.book.noNewUntil);
r = run({ ...emptyBook(500_000), peak: 640_000 }, many, 0, { signals: sigs });
check("20% below the peak: stopped for a review", !!r.book.halted);

const mk = (rr: number): Closed => ({ symbol: "X", sector: "x", entryDate: "", exitDate: "", entry: 1, exit: 1, shares: 1, r: rr, pnl: rr, reason: "", sessions: 1 });
const st = stats([mk(2), mk(2), mk(-1), mk(-1), mk(-1)]);
check("the rulebook's expectancy: 40% at +2R, 60% at -1R is +0.2R", st.expectancyR === 0.2 && st.winRate === 0.4, st);

// The stand-in index: the average move, a bonus left out, joined to the real one.
const two = [
  [{ date: "2020-01-01", close: 100 }, { date: "2020-01-02", close: 102 }, { date: "2020-01-03", close: 51 }, { date: "2020-01-04", close: 52 }],
  [{ date: "2020-01-01", close: 50 }, { date: "2020-01-02", close: 49 }, { date: "2020-01-03", close: 49 }, { date: "2020-01-04", close: 50 }],
];
const ew = equalWeightIndex(two, "2020-01-04", 1);
check("an equal-weight day is the average move", near(ew[0].close, 1000 * (1 + (0.02 - 0.02) / 2)), ew);
check("a halving from a bonus is not a move", near(ew[1].close, ew[0].close * 1), ew[1]);
check("days from the real series on are left to it", ew.every((p) => p.date < "2020-01-04"));
const spliced = spliceIndex(ew, [{ date: "2020-01-04", close: 5000 }, { date: "2020-01-05", close: 5050 }]);
check("the stand-in meets the real index where it starts", spliced.length === ew.length + 2 && near(spliced[ew.length - 1].close, 5000) && spliced[ew.length].date === "2020-01-04" && near(spliced[0].close / spliced[ew.length - 1].close, ew[0].close / ew[ew.length - 1].close), spliced);

const bt = backtest([s], ix, { from: days[210], to: days[N - 1], capital: 500_000 });
check("a backtest runs over the days, the last three years apart", bt.equity.length > 0 && bt.from === days[210] && bt.holdout.from >= bt.holdoutFrom, { trades: bt.trades.length, inSample: bt.inSample.end, holdout: bt.holdout.end });

console.log("\n" + pass + " passed, " + fail + " failed");
if (fail > 0) process.exit(1);
