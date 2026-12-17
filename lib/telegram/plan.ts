// From what was typed or read off the broker's paper to the rows the ledger
// gets: what is already there, what it does to the shares and the cash, and
// the message that asks before anything is written. Pure, so
// scripts/test-telegram-plan.ts runs it.

import type { Transaction } from "@/lib/types";
import { computeCashBalance, type CashSummary } from "@/lib/calculations/cash";
import { deriveFromTransactions, oversold } from "@/lib/calculations/holding";
import { cashbookMoneyNote, cashbookTradeNote, type Cashbook } from "@/lib/brokers/bma-cashbook";

export type DraftTrade = { kind: "trade"; side: "BUY" | "SELL"; symbol: string; date: string; shares: number; price: number; fees: number; notes: string; ref?: string };
// `first`: the money was there for the day's buys (the broker's cashbook
// lists it among them), whenever it is entered here.
export type DraftCash = { kind: "cash"; type: "DEPOSIT" | "WITHDRAWAL"; date: string; amount: number; notes: string; ref?: string; first?: boolean };
export type DraftRow = DraftTrade | DraftCash;

type LedgerTx = { symbol: string; type: string; date: Date | string; shares: number; pricePerShare: number; netAmount: number; notes?: string | null; createdAt?: Date | string | null };
type LedgerCash = { type: "DEPOSIT" | "WITHDRAWAL"; date: Date | string; amount: number; notes?: string | null; createdAt?: Date | string | null };

const dayOf = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const r2 = (v: number) => Math.round(v * 100 + (v >= 0 ? 1e-7 : -1e-7)) / 100;

// The rows of a cashbook, its payments first. CGT and entries that do not
// say what they are stay out, and are said to.
export function cashbookRows(c: Cashbook): { rows: DraftRow[]; left: string[] } {
  const rows: DraftRow[] = [];
  const left: string[] = [];
  for (const m of c.money) {
    if (m.kind === "cgt") left.push(`CGT of Rs ${m.amount.toFixed(2)}: the app already sets it aside at each sale`);
    else if (m.kind === "other") left.push(`“${m.text.slice(0, 50)}”, Rs ${m.amount.toFixed(2)}: not sure what it is`);
    else rows.push({ kind: "cash", type: m.type, date: m.date, amount: m.amount, notes: cashbookMoneyNote(m), ref: m.ref, first: m.type === "DEPOSIT" });
  }
  for (const t of c.trades) rows.push({ kind: "trade", side: t.side, symbol: t.symbol, date: t.date, shares: t.shares, price: t.price, fees: t.fees, notes: cashbookTradeNote(t), ref: t.ref });
  return { rows, left };
}

// Some of `sizes` adding to exactly `want`, fewest steps first: the indexes.
function adding(sizes: number[], want: number): number[] | null {
  const whole = sizes.reduce((s, v) => s + v, 0);
  if (Math.abs(whole - want) < 1e-6) return sizes.map((_, i) => i);
  const single = sizes.findIndex((v) => Math.abs(v - want) < 1e-6);
  if (single >= 0) return [single];
  if (whole < want || sizes.length > 18) return null;
  let found: number[] | null = null;
  const walk = (i: number, left: number, picked: number[]) => {
    if (found || left < -1e-6) return;
    if (Math.abs(left) < 1e-6) {
      found = picked;
      return;
    }
    if (i >= sizes.length) return;
    walk(i + 1, left - sizes[i], [...picked, i]);
    walk(i + 1, left, picked);
  };
  walk(0, want, []);
  return found;
}

const REF_IN_NOTE = /\btrades? \d{6,}|\bvoucher [A-Z]{2,4}\d{5,}/i;
const hasRef = (note: string | null | undefined, ref: string) => new RegExp(`\\b${ref}\\b`).test(String(note ?? ""));

// What of the paper is already on the ledger. A row is there when its trade
// or voucher number is in a note. A row typed by hand has no number and can
// stand for several fills, so those are matched on the day, the side and the
// share, at the price (within a third of a percent, as a typed price may
// include the commission). When typed shares cannot be made up of fills, that
// share's fills are all held back: adding them could count a trade twice.
export function splitPaper(rows: DraftRow[], txs: LedgerTx[], cash: LedgerCash[]): { add: DraftRow[]; there: DraftRow[]; unclear: string[] } {
  const there = new Set<DraftRow>();
  const held = new Set<DraftRow>();
  const unclear: string[] = [];
  const trades = rows.filter((r): r is DraftTrade => r.kind === "trade");
  const money = rows.filter((r): r is DraftCash => r.kind === "cash");
  const ledger = txs.filter((t) => t.type === "BUY" || t.type === "SELL");

  for (const t of trades) if (t.ref && ledger.some((l) => hasRef(l.notes, t.ref!))) there.add(t);
  const groups = new Map<string, DraftTrade[]>();
  for (const t of trades) if (!there.has(t)) groups.set(`${t.date}|${t.side}|${t.symbol}`, [...(groups.get(`${t.date}|${t.side}|${t.symbol}`) ?? []), t]);
  for (const fills of groups.values()) {
    const { date, side, symbol } = fills[0];
    const typed = ledger.filter((l) => l.symbol === symbol && l.type === side && dayOf(l.date) === date && !(fills[0].ref && REF_IN_NOTE.test(String(l.notes ?? ""))));
    let left = [...fills];
    let stuck: LedgerTx | null = null;
    for (const l of [...typed].sort((a, b) => Math.abs(b.shares) - Math.abs(a.shares))) {
      const near = left.filter((f) => Math.abs(f.price / l.pricePerShare - 1) <= 0.0035);
      const hit = adding(near.map((f) => f.shares), Math.abs(l.shares)) ?? null;
      if (!hit) {
        stuck = l;
        break;
      }
      const used = new Set(hit.map((i) => near[i]));
      used.forEach((f) => there.add(f));
      left = left.filter((f) => !used.has(f));
    }
    if (stuck) {
      fills.forEach((f) => {
        there.delete(f);
        held.add(f);
      });
      const sum = fills.reduce((s, f) => s + f.shares, 0);
      unclear.push(`${symbol}: ${sum} ${side === "BUY" ? "bought" : "sold"} on the paper, ${Math.abs(stuck.shares)} at ${stuck.pricePerShare} already typed that day. Delete the typed one in Trades if it is the same, then send this again`);
    }
  }

  const free = cash.filter((c) => !REF_IN_NOTE.test(String(c.notes ?? "")));
  for (const m of money) {
    if (m.ref && cash.some((c) => hasRef(c.notes, m.ref!))) {
      there.add(m);
      continue;
    }
    const i = free.findIndex((c) => c.type === m.type && dayOf(c.date) === m.date && Math.abs(c.amount - m.amount) < 0.01);
    if (i >= 0) {
      free.splice(i, 1);
      there.add(m);
    }
  }
  return { add: rows.filter((r) => !there.has(r) && !held.has(r)), there: rows.filter((r) => there.has(r)), unclear };
}

export type Placed = Array<{ row: DraftRow; at: number }>;

// When each row is entered. Rows go in as they were given; a deposit off the
// cashbook goes in ahead of the day's first trade, so it pays for them.
export function placeRows(rows: DraftRow[], now: number, firstTradeAt: (day: string) => number | null): Placed {
  const early = rows.filter((r) => r.kind === "cash" && r.first);
  return [
    ...early.map((row, i) => ({ row, at: Math.min(now, firstTradeAt(row.date) ?? now) - 1000 * (early.length - i) })),
    ...rows.filter((r) => !early.includes(r)).map((row, i) => ({ row, at: now + i })),
  ];
}

export const txOf = (t: DraftTrade, at: number) => {
  const totalAmount = r2(t.shares * t.price);
  return {
    symbol: t.symbol,
    type: t.side,
    date: new Date(t.date + "T00:00:00.000Z"),
    shares: t.side === "SELL" ? -t.shares : t.shares,
    pricePerShare: t.price,
    totalAmount,
    fees: t.fees,
    netAmount: r2(t.side === "BUY" ? totalAmount + t.fees : totalAmount - t.fees),
    notes: t.notes,
    ratio: "",
    createdAt: new Date(at),
  };
};
export const cashOf = (c: DraftCash, at: number) => ({ type: c.type, date: new Date(c.date + "T00:00:00.000Z"), amount: c.amount, notes: c.notes, createdAt: new Date(at) });

export type Position = { symbol: string; before: number; after: number; average: number };
export type Effect = { positions: Position[]; before: CashSummary; after: CashSummary; blocked: string[]; placed: Placed };

// The ledger with the rows in it, worked out by the app's own rules.
export function effectOf(rows: DraftRow[], txs: LedgerTx[], cash: LedgerCash[], now: number, cgtRatePct: number): Effect {
  const blocked: string[] = [];
  const firstTradeAt = (day: string) => {
    const at = txs.filter((t) => (t.type === "BUY" || t.type === "SELL") && dayOf(t.date) === day && t.createdAt).map((t) => new Date(t.createdAt!).getTime());
    return at.length ? Math.min(...at) : null;
  };
  const placed = placeRows(rows, now, firstTradeAt);
  const trades = rows.filter((r): r is DraftTrade => r.kind === "trade");
  const symbols = [...new Set(trades.map((t) => t.symbol))];
  const newTx = placed.filter((p) => p.row.kind === "trade").map((p) => txOf(p.row as DraftTrade, p.at));
  const newCash = placed.filter((p) => p.row.kind === "cash").map((p) => cashOf(p.row as DraftCash, p.at));
  const positions: Position[] = [];
  for (const symbol of symbols) {
    const mine = txs.filter((t) => t.symbol === symbol);
    const before = deriveFromTransactions(mine as unknown as Transaction[]);
    // Each sale against the shares held by that day, the day's buys counted.
    let sold = 0;
    for (const t of [...trades].filter((x) => x.symbol === symbol && x.side === "SELL").sort((a, b) => a.date.localeCompare(b.date))) {
      const held = deriveFromTransactions(mine.filter((x) => dayOf(x.date) <= t.date) as unknown as Transaction[]).shares;
      const bought = trades.filter((x) => x.symbol === symbol && x.side === "BUY" && x.date <= t.date).reduce((s, x) => s + x.shares, 0);
      if (sold + t.shares > held + bought + 1e-6) blocked.push(`You hold ${Math.max(0, held + bought - sold).toLocaleString("en-US")} ${symbol}, so ${t.shares.toLocaleString("en-US")} cannot be sold`);
      sold += t.shares;
    }
    const all = [...mine, ...newTx.filter((t) => t.symbol === symbol)];
    if (!blocked.length && oversold(all) && !oversold(mine)) blocked.push(`The ${symbol} sold later would be more than you held then`);
    const after = deriveFromTransactions(all as unknown as Transaction[]);
    positions.push({ symbol, before: before.shares, after: after.shares, average: after.avgCost });
  }
  const opts = { cgtRatePct };
  return {
    positions,
    before: computeCashBalance(txs as unknown as Transaction[], cash, opts),
    after: computeCashBalance([...txs, ...newTx] as unknown as Transaction[], [...cash, ...newCash], opts),
    blocked,
    placed,
  };
}

// What to look at twice in typed trades: a price far from the share's last
// close, a day with no trading, or the same trade already there.
export function doubts(rows: DraftRow[], txs: LedgerTx[], o: { close: (symbol: string) => { date: string; close: number } | null; tradingDay: (day: string) => boolean }): string[] {
  const out: string[] = [];
  for (const t of rows) {
    if (t.kind !== "trade") continue;
    const last = o.close(t.symbol);
    const apart = last ? Math.abs(Date.parse(t.date) - Date.parse(last.date)) / 86400000 : Infinity;
    const off = last && last.close > 0 ? (t.price / last.close - 1) * 100 : 0;
    // A share moves 10% a day at most.
    if (last && apart <= 7 && Math.abs(off) > 10 + 5 * Math.min(apart, 3)) out.push(`${t.symbol} closed at ${price(last.close)} on ${dayLabel(last.date)}, and this price is ${Math.abs(off).toFixed(0)}% ${off > 0 ? "above" : "below"} it`);
    if (!o.tradingDay(t.date)) out.push(`The market was closed on ${dayLabel(t.date)}`);
    if (txs.some((l) => l.symbol === t.symbol && l.type === t.side && dayOf(l.date) === t.date && Math.abs(Math.abs(l.shares) - t.shares) < 1e-6 && Math.abs(l.pricePerShare / t.price - 1) <= 0.0035)) out.push(`${t.side === "BUY" ? "Buy" : "Sell"} ${count(t.shares)} ${t.symbol} is already on the ledger for that day. Add it only if this is a second one`);
  }
  return [...new Set(out)];
}

// --- What the bot says -------------------------------------------------------

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const rs = (v: number) => `Rs ${Math.round(v).toLocaleString("en-US")}`;
const count = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const price = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 4 });
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayLabel = (day: string) => {
  const t = new Date(day + "T00:00:00Z");
  return `${WEEKDAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
};

const MOST_LINES = 45; // what fits in one Telegram message with the rest

// The rows, a line each; fills of one share at one price are one line.
export function rowLines(rows: DraftRow[]): string[] {
  const all = everyLine(rows);
  return all.length <= MOST_LINES ? all : [...all.slice(0, MOST_LINES), `… and ${all.length - MOST_LINES} more lines`];
}

function everyLine(rows: DraftRow[]): string[] {
  const days = [...new Set(rows.map((r) => r.date))].sort();
  const out: string[] = [];
  for (const day of days) {
    out.push(`<b>${dayLabel(day)}</b>`);
    const merged = new Map<string, DraftTrade & { fills: number }>();
    for (const r of rows.filter((x) => x.date === day)) {
      if (r.kind === "cash") {
        out.push(`${r.type === "DEPOSIT" ? "Deposit" : "Withdraw"} ${rs(r.amount)}`);
        continue;
      }
      const k = `${r.side}|${r.symbol}|${r.price}`;
      const m = merged.get(k);
      if (m) {
        m.shares += r.shares;
        m.fees += r.fees;
        m.fills++;
      } else merged.set(k, { ...r, fills: 1 });
    }
    for (const t of merged.values()) {
      const net = t.side === "BUY" ? t.shares * t.price + t.fees : t.shares * t.price - t.fees;
      out.push(`${t.side === "BUY" ? "Buy" : "Sell"} ${count(t.shares)} ${esc(t.symbol)} at ${price(t.price)} = ${rs(net)}${t.fills > 1 ? ` (${t.fills} fills)` : ""}`);
    }
  }
  return out;
}

const named = (rows: DraftRow[]) => {
  const t = rows.filter((r) => r.kind === "trade").length, d = rows.length - t;
  return [t ? `${t} trade${t > 1 ? "s" : ""}` : "", d ? `${d} payment${d > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
};

export const positionLines = (e: Effect) => e.positions.map((p) => `${esc(p.symbol)}: ${count(p.before)} → ${count(p.after)} shares${p.after > 0 ? `, average ${price(r2(p.average))}` : ""}`);

export function cashLine(e: Effect): string {
  const auto = e.after.impliedDeposits - e.before.impliedDeposits;
  return `Cash: ${rs(e.before.balance)} → ${rs(e.after.balance)}${auto > 1 ? `, with ${rs(auto)} added as an automatic deposit` : auto < -1 ? `, ${rs(-auto)} less in automatic deposits` : ""}`;
}

export function askText(rows: DraftRow[], e: Effect, o: { there?: DraftRow[]; left?: string[]; problems?: string[]; doubts?: string[]; brokerCash?: number | null; brokerDay?: string } = {}): string {
  const fees = rows.reduce((s, r) => s + (r.kind === "trade" ? r.fees : 0), 0);
  const what = rows.length === 1 ? (rows[0].kind === "trade" ? "this trade" : "this payment") : named(rows);
  return [
    `<b>Add ${what}?</b>`,
    ...rowLines(rows),
    ...(fees > 0 ? [`Broker's charges in it: Rs ${fees.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`] : []),
    "",
    ...positionLines(e),
    cashLine(e),
    ...(o.brokerCash != null ? [`The cashbook's own balance${o.brokerDay ? ` on ${dayLabel(o.brokerDay)}` : ""}: ${rs(o.brokerCash)}`] : []),
    ...(o.there?.length ? [`Already on the ledger: ${named(o.there)}`] : []),
    ...(o.left ?? []).map((l) => `Left out: ${esc(l)}`),
    ...(o.problems ?? []).map((l) => `Not read: ${esc(l)}`),
    ...(o.doubts ?? []).map((l) => `⚠️ ${esc(l)}`),
  ].join("\n");
}

// The same message after Cancel or Undo.
export const closedText = (title: string, rows: DraftRow[], tail: string[] = []) => [`<b>${title}</b>`, ...rowLines(rows), ...(tail.length ? ["", ...tail] : [])].join("\n");

export function addedText(rows: DraftRow[], e: Effect, askWhy: boolean): string {
  return [
    `✅ <b>Added</b>`,
    ...rowLines(rows),
    "",
    ...positionLines(e),
    cashLine(e),
    ...(askWhy ? ["", "Why this trade? Send me the reason in a line and I will show it to you again in 3 months and a year."] : []),
  ].join("\n");
}

export const HELP = [
  "<b>Send me a trade and I will put it on your ledger.</b>",
  "MEBL 50 543.92",
  "sell MEBL 50 550",
  "16 dec PAKT 10 1500",
  "deposit 200000",
  "",
  "Or send the broker's cashbook or confirmation as a PDF. I show what will be added and wait for your Add.",
].join("\n");
