// BMA's cashbook PDF (lib/brokers/bma-cashbook), on a sheet laid out like
// theirs with made-up trades, numbers and names.
// Run: npx tsx scripts/test-bma-cashbook.ts
import { cashbookMoneyNote, cashbookTradeNote, isBmaCashbook, parseBmaCashbook } from "../lib/brokers/bma-cashbook";
import { parseBmaNote } from "../lib/brokers/bma-note";
import type { PosItem } from "../lib/pdf/pos-text";

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, extra: unknown = "") => {
  cond ? (pass++, console.log(`  ok   ${label}`)) : (fail++, console.log(`  FAIL ${label}  ${typeof extra === "string" ? extra : JSON.stringify(extra)}`));
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const W = 5.1; // a digit's width, near enough
const at = (x: number, y: number, s: string, w = s.length * W): PosItem => ({ x, y, w, s });
const right = (edge: number, y: number, s: string): PosItem => at(edge - s.length * W, y, s);

type Fill = { ref: string; symbol: string; side: "BUY" | "SELL"; qty: number; price: number; brk: number; fed?: number; cvt?: number; wht?: number };
type Pay = { ref: string; text: string; debit?: number; credit?: number };

const DAY = "17/12/2026";
const header = (y = 60): PosItem[] => [
  at(300, y, "CashBook Report W.R.T Trades"),
  at(20, y + 60, "From :"), at(110, y + 60, "17-Dec-26"),
  at(400, y + 60, "To Date:"), at(480, y + 60, "17-Dec-26"),
];
const headings = (y = 200): PosItem[] => [at(20.6, y, "Trade/Vouch #", 64), at(90, y, "Date", 20), at(250, y, "Settle", 30), at(453, y, "Description", 54), at(622.2, y, "Debit", 25), at(710.8, y, "Credit", 28), at(805.6, y, "Balance", 38)];

// One sheet: the opening balance, the rows, and the totals under them.
function sheet(opening: number, rows: Array<Fill | Pay>, o: { totals?: boolean; spoil?: (items: PosItem[]) => PosItem[]; dr?: boolean } = {}): PosItem[] {
  const items = [...header(), ...headings()];
  let y = 220, balance = opening, debit = 0, credit = opening;
  items.push(at(374, y, "OPENING BALANCE"), right(677, y, "0.00"), right(765, y, fmt(opening)), right(876, y, `${fmt(opening)} CR`));
  for (const r of rows) {
    y += "symbol" in r ? 25 : 20;
    let dr = 0, cr = 0;
    if ("symbol" in r) {
      const fed = r.fed ?? 0, charges = r.brk + fed + (r.cvt ?? 0) + (r.wht ?? 0);
      const booked = r2(r.side === "BUY" ? r.qty * r.price + charges : r.qty * r.price - charges);
      if (r.side === "BUY") dr = booked;
      else cr = booked;
      items.push(at(34.5, y, r.ref), at(374, y - 6.3, `${r.symbol} ${r.side} ${r.qty} @ ${r.price} , BRK = ${r.brk.toFixed(2)} ,`), at(374, y + 6.3, `CVT = ${(r.cvt ?? 0).toFixed(2)} , WHT = ${(r.wht ?? 0).toFixed(2)} , FED = ${fed ? fed.toFixed(2) : ".00"}`));
    } else {
      dr = r.debit ?? 0;
      cr = r.credit ?? 0;
      items.push(at(22, y, r.ref), at(374, y, r.text));
    }
    balance = r2(balance + cr - dr);
    debit = r2(debit + dr);
    credit = r2(credit + cr);
    items.push(at(91, y, DAY), at(255, y, "18/12/2026"), at(316, y, "01"), right(677, y, fmt(dr)), right(765, y, fmt(cr)), right(876, y, `${fmt(Math.abs(balance))} ${balance < 0 ? "DR" : "CR"}`));
  }
  if (o.totals !== false) {
    y += 30;
    items.push(at(20, y, "Total:"), right(677, y, fmt(debit)), right(765, y, fmt(credit)));
    items.push(at(20, y + 20, "OutStanding Cash Withdrawl Amount:"), at(559, y + 20, "0.00"));
    items.push(at(20, y + 40, "Net Cashbook Balance:"), at(559, y + 40, `${fmt(Math.abs(balance))} ${balance < 0 ? "DR" : "CR"}`));
    items.push(at(20, y + 60, "Clearing Type"), at(300, y + 60, "UnBilled Amount"));
    items.push(at(20, y + 80, "Grand Total:"), at(559, y + 80, "0.00"));
  }
  return o.spoil ? o.spoil(items) : items;
}

const FILLS: Fill[] = [
  { ref: "90000001", symbol: "AAA", side: "BUY", qty: 56, price: 558.78, brk: 46.94, fed: 7.04 },
  { ref: "90000002", symbol: "AAA", side: "BUY", qty: 28, price: 558.78, brk: 23.47, fed: 3.52 },
  { ref: "90000003", symbol: "BBB-XD", side: "SELL", qty: 200, price: 76.05, brk: 22.82 },
];
const PAYS: Pay[] = [
  { ref: "GBR0900001", text: "CDC raast payment", credit: 50000 },
  { ref: "GJV0900002", text: "NCCPL CGT for November", debit: 120.5 },
  { ref: "GJV0900003", text: "Custody charges", debit: 10 },
  { ref: "GJV0900004", text: "ADJ 22", credit: 3 },
];

console.log("a day's cashbook");
const pages = [sheet(1000, [PAYS[0], ...FILLS, ...PAYS.slice(1)])];
const c = parseBmaCashbook(pages)!;
ok("known as one", isBmaCashbook(pages));
ok("adds up: no problems", c.problems.length === 0, c.problems);
ok("the dates", c.from === "2026-12-17" && c.to === "2026-12-17", [c.from, c.to]);
ok("three fills and four payments", c.trades.length === 3 && c.money.length === 4, [c.trades.length, c.money.length]);
ok("a buy", JSON.stringify(c.trades[0]) === JSON.stringify({ ref: "90000001", date: "2026-12-17", symbol: "AAA", side: "BUY", shares: 56, price: 558.78, brokerage: 46.94, otherCharges: 0, fed: 7.04, fedWorkedOut: false, fees: 53.98 }), c.trades[0]);
ok("a sale of a share gone ex", c.trades[2].symbol === "BBB-XD" && c.trades[2].side === "SELL" && c.trades[2].shares === 200);
ok("tax not billed yet is worked out at 15%", c.trades[2].fedWorkedOut && c.trades[2].fed === 3.42 && c.trades[2].fees === 26.24, c.trades[2]);
ok("the opening and the closing balance", c.opening === 1000 && c.closing === r2(1000 + 50000 - 120.5 - 10 + 3 - (56 * 558.78 + 53.98) - (28 * 558.78 + 26.99) + (200 * 76.05 - 22.82)), [c.opening, c.closing]);
ok("what each payment is", c.money.map((m) => m.kind).join() === "payment,cgt,charge,other", c.money.map((m) => m.kind));
ok("in and out", c.money.map((m) => m.type).join() === "DEPOSIT,WITHDRAWAL,WITHDRAWAL,DEPOSIT");
ok("a fill's note", cashbookTradeNote(c.trades[2]) === "BMA cashbook 17 Dec 2026, trade 90000003: brokerage 22.82 + FED 3.42 (worked out at 15%)", cashbookTradeNote(c.trades[2]));
ok("a payment's note", cashbookMoneyNote(c.money[0]) === "CDC raast payment (BMA voucher GBR0900001)");

console.log("\nthe totals alone on the last page");
const long = sheet(1000, [PAYS[0], ...FILLS], { totals: false });
const whole = sheet(1000, [PAYS[0], ...FILLS]);
const cut = whole.find((i) => i.s === "Total:")!.y - 5;
const two = parseBmaCashbook([long, whole.filter((i) => i.y >= cut).map((i) => ({ ...i, y: i.y - cut + 60 }))])!;
ok("read with the first page's columns", two.problems.length === 0 && two.trades.length === 3 && two.closing != null, two.problems);

console.log("\nwhat does not add up is refused");
const wrong = (spoil: (items: PosItem[]) => PosItem[], rows: Array<Fill | Pay> = [PAYS[0], ...FILLS]) => parseBmaCashbook([sheet(1000, rows, { spoil })])!.problems;
const swap = (find: RegExp, to: string) => (items: PosItem[]) => items.map((i) => (find.test(i.s) ? { ...i, s: i.s.replace(find, to) } : i));
ok("a quantity misread", wrong(swap(/BUY 56/, "BUY 66")).some((p) => /90000001: 66 x 558\.78/.test(p)), wrong(swap(/BUY 56/, "BUY 66")));
ok("a price misread", wrong(swap(/76\.05/, "78.05")).length > 0);
ok("a row lost", wrong((items) => items.filter((i) => !(i.y > 285 && i.y < 305 && i.x < 600))).length > 0);
ok("a total that is not the sum", wrong((items) => items.map((i, k) => (items[k - 1]?.s === "Total:" ? { ...i, s: "1.00" } : i))).some((p) => /the debits add to/.test(p)));
ok("a description that cannot be read", wrong(swap(/ , BRK = 46\.94 ,/, "")).some((p) => /could not be read/.test(p)));
ok("no totals at all", parseBmaCashbook([sheet(1000, [PAYS[0]], { totals: false })])!.problems.some((p) => /totals line/.test(p)));
ok("an empty day", parseBmaCashbook([sheet(1000, [])])!.problems.includes("no trades or payments in it"));

console.log("\nother papers");
ok("a contract note is not a cashbook", parseBmaCashbook([[at(20, 50, "Trade Confirmation"), at(20, 80, "AAA 350 80.50")]]) === null);
ok("the note reader finds nothing in a cashbook", parseBmaNote([pages[0].map((i) => i.s)]).length === 0);
ok("overdrawn", parseBmaCashbook([sheet(100, [FILLS[0]])])!.closing! < 0 && parseBmaCashbook([sheet(100, [FILLS[0]])])!.problems.length === 0, parseBmaCashbook([sheet(100, [FILLS[0]])])!.problems);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
