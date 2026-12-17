// BMA Capital's "CashBook Report W.R.T Trades": every fill of the day with its
// charges, the money that came in and went out, and the running balance.
//
// Design rule, as in bma-note.ts: nothing is taken from a cashbook that does
// not add up. Every fill must satisfy quantity x price + or - its charges =
// the amount booked, every row must move the printed balance by its own
// amount, and the columns must come to the printed totals and net balance.
//
// The report's FED column is the 15% sales tax on the brokerage. BMA bills it
// a day later, so a fill of the day prints .00 there: it is worked out from
// the brokerage (exact against the billed notes) and marked as such.
// Pure, so scripts/test-bma-cashbook.ts runs it.

import { SST_ON_COMMISSION } from "@/lib/calculations/fees";
import type { PosItem } from "@/lib/pdf/pos-text";

export type CashbookTrade = {
  ref: string; // the exchange's trade number
  date: string;
  symbol: string;
  side: "BUY" | "SELL";
  shares: number;
  price: number;
  brokerage: number;
  otherCharges: number; // CVT + WHT
  fed: number;
  fedWorkedOut: boolean; // not billed yet
  fees: number; // brokerage + other charges + FED
};

export type CashbookMoney = {
  ref: string; // the broker's voucher
  date: string;
  type: "DEPOSIT" | "WITHDRAWAL";
  amount: number;
  text: string;
  // cgt: NCCPL's capital gains tax, which the app already holds back at each
  // sale; other: nothing here says what it is, so it is not recorded.
  kind: "payment" | "charge" | "cgt" | "other";
};

export type Cashbook = {
  from: string;
  to: string;
  opening: number;
  closing: number | null;
  trades: CashbookTrade[];
  money: CashbookMoney[];
  problems: string[]; // non-empty = do NOT record
};

const r2 = (v: number) => Math.round(v * 100 + (v >= 0 ? 1e-7 : -1e-7)) / 100;
const num = (s: string) => Number(s.replace(/,/g, ""));
const near = (a: number, b: number, tol = 0.011) => Math.abs(a - b) <= tol;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function isoDate(s: string): string {
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(s);
  const mo = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return m && mo ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${String(mo).padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

const N = "([\\d,]*\\.?\\d+)";
const TRADE = new RegExp(`^([A-Z0-9][A-Z0-9-]{1,14})\\s+(BUY|SELL)\\s+([\\d,]+)\\s*@\\s*${N}\\s*,\\s*BRK\\s*=\\s*${N}\\s*,\\s*CVT\\s*=\\s*${N}\\s*,\\s*WHT\\s*=\\s*${N}\\s*,\\s*FED\\s*=\\s*${N}$`);
const MONEY = /^([\d,]*\.\d{2})(?:\s*(CR|DR))?$/;
const REF = /^(?:\d{6,12}|[A-Z]{2,4}\d{5,12})$/;

function moneyKind(text: string, credit: boolean): CashbookMoney["kind"] {
  const t = text.toLowerCase();
  if (/\bcgt\b|capital\s*gain/.test(t)) return "cgt";
  if (!credit && /custody|charge|tariff|\bfees?\b|maintenance|penalt/.test(t)) return "charge";
  if (/raast|ibft|cheque|\bchq\b|transfer|payment|receipt|received|deposit|withdraw|\bfund/.test(t)) return "payment";
  return "other";
}

export const isBmaCashbook = (pages: PosItem[][]) => {
  const all = pages.flat().map((i) => i.s);
  return all.some((s) => /cash\s*book/i.test(s)) && all.some((s) => /^Trade\/Vouch\s*#/i.test(s));
};

// Null when the pages are not a BMA cashbook at all.
export function parseBmaCashbook(pages: PosItem[][]): Cashbook | null {
  if (!isBmaCashbook(pages)) return null;
  const out: Cashbook = { from: "", to: "", opening: 0, closing: null, trades: [], money: [], problems: [] };
  let balance: number | null = null;
  let debits = 0, credits = 0;
  let totals: { debit: number; credit: number } | null = null;

  // The value right of a label on the same line ("From :" → "19-Nov-26").
  const beside = (items: PosItem[], label: RegExp) => {
    const l = items.find((i) => label.test(i.s));
    if (!l) return "";
    return items.filter((i) => Math.abs(i.y - l.y) < 4 && i.x > l.x + 5).sort((a, b) => a.x - b.x)[0]?.s ?? "";
  };

  type Columns = { desc: PosItem; debit: PosItem; credit: PosItem; bal: PosItem };
  let columns: Columns | null = null;
  for (const items of pages) {
    out.from ||= isoDate(beside(items, /^From\s*:/i));
    out.to ||= isoDate(beside(items, /^To\s*Date\s*:/i));
    const head = items.find((i) => /^Trade\/Vouch\s*#/i.test(i.s));
    const col = (name: RegExp) => items.find((i) => name.test(i.s) && head && Math.abs(i.y - head.y) < 4);
    const found = { desc: col(/^Description$/i), debit: col(/^Debit$/i), credit: col(/^Credit$/i), bal: col(/^Balance$/i) };
    if (found.desc && found.debit && found.credit && found.bal) columns = found as Columns;
    if (!columns) {
      out.problems.push("no column headings");
      continue;
    }
    const { desc, debit, credit, bal } = columns;
    // A money cell belongs to the column its right edge sits under: each
    // column ends about halfway to the next heading.
    const edges = [(debit.x + debit.w + credit.x) / 2 + 22, (credit.x + credit.w + bal.x) / 2 + 22];
    const column = (i: PosItem) => {
      const right = i.x + i.w;
      return right < edges[0] ? "debit" : right < edges[1] ? "credit" : "balance";
    };
    const moneyFrom = debit.x - 40; // amounts reach left of their heading
    const body = head ? items.filter((i) => i.y > head.y + 5) : items; // the last page may carry only totals
    const total = body.find((i) => /^Total:$/i.test(i.s) && i.x < 80);
    const end = total?.y ?? Infinity;

    // A row is the line its number (or "OPENING BALANCE") stands on; a fill's
    // description takes two lines, just above and below it.
    const rows = body
      .filter((i) => i.y < end - 5 && ((i.x < 80 && REF.test(i.s)) || /^OPENING\s+BALANCE$/i.test(i.s)))
      .map((i) => ({ y: i.y, ref: REF.test(i.s) ? i.s : "", cells: [] as PosItem[] }))
      .sort((a, b) => a.y - b.y);
    for (const i of body) {
      if (i.y >= end - 5) continue;
      const row = rows.reduce<(typeof rows)[number] | null>((m, r) => (!m || Math.abs(r.y - i.y) < Math.abs(m.y - i.y) ? r : m), null);
      if (row && Math.abs(row.y - i.y) <= 10) row.cells.push(i);
      else if (/BRK\s*=/.test(i.s)) out.problems.push(`"${i.s.slice(0, 40)}" belongs to no row`);
    }

    for (const r of rows) {
      const cell = (want: string) => {
        const c = r.cells.find((i) => i.x >= moneyFrom && MONEY.test(i.s) && column(i) === want);
        const m = c ? MONEY.exec(c.s)! : null;
        return m ? (m[2] === "DR" ? -1 : 1) * num(m[1]) : null;
      };
      const text = r.cells
        .filter((i) => i.x >= desc.x - 100 && i.x < moneyFrom && !/^\d{2}$/.test(i.s) && !/^\d{2}\/\d{2}\/\d{4}$/.test(i.s) && i.s !== r.ref)
        .sort((a, b) => (Math.abs(a.y - b.y) > 3 ? a.y - b.y : a.x - b.x))
        .map((i) => i.s)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const dr = cell("debit") ?? 0, cr = cell("credit") ?? 0, after = cell("balance");
      if (!r.ref) {
        out.opening = after ?? r2(cr - dr);
        balance = out.opening;
        debits = r2(debits + dr);
        credits = r2(credits + cr);
        continue;
      }
      debits = r2(debits + dr);
      credits = r2(credits + cr);
      if (after == null) out.problems.push(`${r.ref}: no balance printed`);
      else if (balance != null && !near(balance + cr - dr, after)) out.problems.push(`${r.ref}: the balance moves by ${r2(after - balance).toFixed(2)}, the row says ${r2(cr - dr).toFixed(2)}`);
      balance = after ?? balance;
      const date = isoDate(r.cells.filter((i) => /^\d{2}\/\d{2}\/\d{4}$/.test(i.s)).sort((a, b) => a.x - b.x)[0]?.s ?? "");
      if (!date) out.problems.push(`${r.ref}: no date`);

      if (/^\d+$/.test(r.ref)) {
        const m = TRADE.exec(text);
        if (!m) {
          out.problems.push(`${r.ref}: "${text.slice(0, 60)}" could not be read`);
          continue;
        }
        const side = m[2] as "BUY" | "SELL";
        const shares = num(m[3]), price = num(m[4]), brokerage = num(m[5]);
        const otherCharges = r2(num(m[6]) + num(m[7])), billed = num(m[8]);
        const gross = r2(shares * price);
        const charges = r2(brokerage + otherCharges + billed);
        const booked = side === "BUY" ? dr : cr;
        if (!near(side === "BUY" ? gross + charges : gross - charges, booked)) out.problems.push(`${r.ref}: ${shares} x ${price} ${side === "BUY" ? "+" : "-"} ${charges.toFixed(2)} is not ${booked.toFixed(2)}`);
        const fedWorkedOut = billed === 0 && brokerage > 0;
        const fed = fedWorkedOut ? r2(brokerage * SST_ON_COMMISSION) : billed;
        out.trades.push({ ref: r.ref, date, symbol: m[1], side, shares, price, brokerage, otherCharges, fed, fedWorkedOut, fees: r2(brokerage + otherCharges + fed) });
      } else {
        const amount = cr > 0 ? cr : dr;
        if (!(amount > 0)) continue;
        out.money.push({ ref: r.ref, date, type: cr > 0 ? "DEPOSIT" : "WITHDRAWAL", amount, text, kind: moneyKind(text, cr > 0) });
      }
    }

    if (total) {
      const line = body.filter((i) => Math.abs(i.y - total.y) < 4 && MONEY.test(i.s));
      const at = (want: string) => line.find((i) => column(i) === want);
      const d = at("debit"), c = at("credit");
      if (d && c) totals = { debit: num(d.s), credit: num(c.s) };
      const net = beside(items, /^Net\s+Cashbook\s+Balance/i);
      const m = MONEY.exec(net);
      if (m) out.closing = (m[2] === "DR" ? -1 : 1) * num(m[1]);
    }
  }

  if (!out.trades.length && !out.money.length) out.problems.push("no trades or payments in it");
  if (!totals) out.problems.push("the totals line was not found");
  else {
    if (!near(totals.debit, debits)) out.problems.push(`the debits add to ${debits.toFixed(2)}, the report says ${totals.debit.toFixed(2)}`);
    if (!near(totals.credit, credits)) out.problems.push(`the credits add to ${credits.toFixed(2)}, the report says ${totals.credit.toFixed(2)}`);
  }
  if (out.closing != null && balance != null && !near(out.closing, balance)) out.problems.push(`the last balance is ${balance.toFixed(2)}, the report says ${out.closing.toFixed(2)}`);
  if (out.closing == null) out.closing = balance;
  return out;
}

const DAY = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y}`;
};

// What the ledger keeps with each row: where it came from, and the number
// that says it is already there when the same cashbook comes again.
export const cashbookTradeNote = (t: CashbookTrade) => `BMA cashbook ${DAY(t.date)}, trade ${t.ref}: brokerage ${t.brokerage.toFixed(2)} + FED ${t.fed.toFixed(2)}${t.fedWorkedOut ? " (worked out at 15%)" : ""}`;
export const cashbookMoneyNote = (m: CashbookMoney) => `${m.text.replace(/\s+/g, " ").slice(0, 80)} (BMA voucher ${m.ref})`;
