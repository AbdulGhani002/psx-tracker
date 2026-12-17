// From a message or a cashbook to ledger rows: lib/telegram/plan.
// Run: npx tsx scripts/test-telegram-plan.ts
import { addedText, askText, cashLine, cashOf, cashbookRows, doubts, effectOf, placeRows, splitPaper, txOf, type DraftCash, type DraftRow, type DraftTrade } from "../lib/telegram/plan";
import type { Cashbook } from "../lib/brokers/bma-cashbook";
import { computePSXFees } from "../lib/calculations/fees";

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, extra: unknown = "") => {
  cond ? (pass++, console.log(`  ok   ${label}`)) : (fail++, console.log(`  FAIL ${label}  ${typeof extra === "string" ? extra : JSON.stringify(extra)}`));
};
const near = (a: number, b: number, tol = 0.011) => Math.abs(a - b) <= tol;

const D = "2026-12-17";
const NOW = Date.parse("2026-12-17T12:00:00Z"); // 5 pm in Karachi
const buy = (symbol: string, shares: number, price: number, o: Partial<DraftTrade> = {}): DraftTrade => ({ kind: "trade", side: "BUY", symbol, date: D, shares, price, fees: computePSXFees({ shares, price, type: "BUY" }).fee, notes: "", ...o });
const sell = (symbol: string, shares: number, price: number, o: Partial<DraftTrade> = {}): DraftTrade => ({ ...buy(symbol, shares, price), side: "SELL", ...o });
const dep = (amount: number, o: Partial<DraftCash> = {}): DraftCash => ({ kind: "cash", type: "DEPOSIT", date: D, amount, notes: "", ...o });
const led = (t: DraftTrade, at: string) => txOf(t, Date.parse(at));

console.log("what the rows do to the ledger");
const old = [led(buy("AAA", 100, 100, { date: "2026-10-01" }), "2026-10-01T10:00:00Z")];
const cash0 = [cashOf(dep(50000, { date: "2026-10-01" }), Date.parse("2026-10-01T09:00:00Z"))];
let e = effectOf([buy("AAA", 50, 110)], old, cash0, NOW, 15);
ok("shares after", e.positions[0].before === 100 && e.positions[0].after === 150);
ok("cash pays for it", near(e.before.balance - e.after.balance, 50 * 110 + buy("AAA", 50, 110).fees), [e.before.balance, e.after.balance]);
ok("no automatic deposit", e.after.impliedDeposits === 0);
e = effectOf([buy("AAA", 1000, 110)], old, cash0, NOW, 15);
ok("short of cash: the rest is an automatic deposit", e.after.balance === 0 && near(e.after.impliedDeposits, 110000 + buy("AAA", 1000, 110).fees - e.before.balance, 0.02));
ok("and it says so", /added as an automatic deposit/.test(cashLine(e)), cashLine(e));
e = effectOf([sell("AAA", 40, 120)], old, cash0, NOW, 15);
ok("a sale", e.positions[0].after === 60 && e.blocked.length === 0);
ok("its tax is held back", near(e.after.cgtWithheld, (40 * 120 - sell("AAA", 40, 120).fees - 40 * (old[0].netAmount / 100)) * 0.15, 0.02), e.after.cgtWithheld);
e = effectOf([sell("AAA", 140, 120)], old, cash0, NOW, 15);
ok("more than held: blocked", e.blocked[0] === "You hold 100 AAA, so 140 cannot be sold", e.blocked);
e = effectOf([buy("AAA", 50, 110), sell("AAA", 140, 120)], old, cash0, NOW, 15);
ok("bought and sold the same day: fine", e.blocked.length === 0 && e.positions[0].after === 10);
e = effectOf([sell("AAA", 60, 120), sell("AAA", 60, 120)], old, cash0, NOW, 15);
ok("two sales, too many between them", e.blocked.length === 1, e.blocked);
e = effectOf([sell("AAA", 50, 120, { date: "2026-09-01" })], old, cash0, NOW, 15);
ok("sold before it was bought: blocked", e.blocked.length === 1);
e = effectOf([sell("AAA", 60, 120, { date: "2026-11-05" })], [...old, led(sell("AAA", 90, 120, { date: "2026-12-10" }), "2026-12-10T10:00:00Z")], cash0, NOW, 15);
ok("an old sale that leaves too few for a later one: blocked", e.blocked.length === 1 && /sold later/.test(e.blocked[0]), e.blocked);

console.log("\na deposit typed on its day goes in as typed");
const typedBuy = [...old, led(buy("AAA", 1000, 110), "2026-12-17T06:00:00Z")];
e = effectOf([dep(200000)], typedBuy, cash0, NOW, 15);
ok("typed after the buy: it stays as cash", near(e.after.balance, 200000), e.after.balance);
e = effectOf([dep(200000), buy("AAA", 1000, 110)], old, cash0, NOW, 15);
ok("typed above the buy: it pays for it", near(e.after.balance, e.before.balance + 200000 - 110000 - buy("AAA", 1000, 110).fees, 0.02) && e.after.impliedDeposits === 0);

console.log("\na deposit off the cashbook pays for the day's buys");
e = effectOf([dep(200000, { first: true })], typedBuy, cash0, NOW, 15);
ok("it goes in ahead of the buy", e.after.impliedDeposits === 0 && near(e.after.balance, 50000 - old[0].netAmount + 200000 - typedBuy[1].netAmount, 0.02), e.after);
ok("and the automatic deposit goes", /less in automatic deposits/.test(cashLine(e)), cashLine(e));
const placed = placeRows([buy("AAA", 1, 1), dep(1, { first: true }), dep(2, { first: true })], NOW, () => Date.parse("2026-12-17T06:00:00Z"));
ok("in order, before the first trade", placed.map((p) => (p.row.kind === "cash" ? p.row.amount : "t")).join() === "1,2,t" && placed[1].at < Date.parse("2026-12-17T06:00:00Z") && placed[0].at < placed[1].at);

console.log("\na cashbook's rows");
const book: Cashbook = {
  from: D, to: D, opening: 0, closing: 100, problems: [],
  trades: [
    { ref: "90000001", date: D, symbol: "AAA", side: "BUY", shares: 56, price: 558.78, brokerage: 46.94, otherCharges: 0, fed: 7.04, fedWorkedOut: false, fees: 53.98 },
    { ref: "90000002", date: D, symbol: "AAA", side: "BUY", shares: 28, price: 558.78, brokerage: 23.47, otherCharges: 0, fed: 3.52, fedWorkedOut: false, fees: 26.99 },
    { ref: "90000003", date: D, symbol: "AAA", side: "BUY", shares: 116, price: 558.78, brokerage: 97.23, otherCharges: 0, fed: 14.59, fedWorkedOut: true, fees: 111.82 },
    { ref: "90000004", date: D, symbol: "AAA", side: "BUY", shares: 50, price: 553.01, brokerage: 41.48, otherCharges: 0, fed: 6.22, fedWorkedOut: false, fees: 47.7 },
    { ref: "90000005", date: D, symbol: "BBB", side: "SELL", shares: 200, price: 76.05, brokerage: 22.82, otherCharges: 0, fed: 3.42, fedWorkedOut: false, fees: 26.24 },
  ],
  money: [
    { ref: "GBR0900001", date: D, type: "DEPOSIT", amount: 500000, text: "CDC raast payment", kind: "payment" },
    { ref: "GJV0900002", date: D, type: "WITHDRAWAL", amount: 360.3, text: "NCCPL CGT", kind: "cgt" },
    { ref: "GJV0900003", date: D, type: "WITHDRAWAL", amount: 1, text: "Custody charges", kind: "charge" },
    { ref: "GJV0900004", date: D, type: "DEPOSIT", amount: 12, text: "ADJ 22", kind: "other" },
  ],
};
const { rows, left } = cashbookRows(book);
ok("five trades and two payments", rows.filter((r) => r.kind === "trade").length === 5 && rows.filter((r) => r.kind === "cash").length === 2);
ok("CGT and what it cannot name are left out, and said", left.length === 2 && /CGT/.test(left[0]) && /ADJ 22/.test(left[1]), left);
ok("notes carry the numbers", rows.some((r) => r.notes === "BMA cashbook 17 Dec 2026, trade 90000001: brokerage 46.94 + FED 7.04") && rows.some((r) => r.notes === "CDC raast payment (BMA voucher GBR0900001)"), rows.map((r) => r.notes));

console.log("\nwhat is already there");
const fresh = splitPaper(rows, [], []);
ok("an empty ledger: all of it is new", fresh.add.length === 7 && fresh.there.length === 0 && fresh.unclear.length === 0);
const full = effectOf(rows, [], [], NOW, 15);
void full;
const after = rows.filter((r): r is DraftTrade => r.kind === "trade").map((t, i) => txOf(t, NOW + i));
const afterCash = rows.filter((r): r is DraftCash => r.kind === "cash").map((c, i) => cashOf(c, NOW + i));
const again = splitPaper(rows, after, afterCash);
ok("sent twice: nothing new", again.add.length === 0 && again.there.length === 7, again);
const typed200 = [led(buy("AAA", 200, 558.78), "2026-12-17T06:00:00Z")];
let s = splitPaper(rows, typed200, []);
ok("one typed row stands for three fills", s.there.filter((r) => r.kind === "trade").length === 3 && s.add.filter((r) => r.kind === "trade").length === 2 && s.unclear.length === 0, s);
const typedNet = [led(buy("AAA", 200, 559.62), "2026-12-17T06:00:00Z")];
ok("typed at the net rate: the same trade", splitPaper(rows, typedNet, []).there.length === 3);
const typed84 = [led(buy("AAA", 84, 558.78), "2026-12-17T06:00:00Z")];
ok("some of the fills", splitPaper(rows, typed84, []).there.map((r) => r.ref).join() === "90000001,90000002", splitPaper(rows, typed84, []).there);
const typedOdd = [led(buy("AAA", 205, 558.78), "2026-12-17T06:00:00Z")];
s = splitPaper(rows, typedOdd, []);
ok("typed shares the fills cannot make: that share waits", s.add.every((r) => r.kind === "cash" || r.symbol === "BBB") && s.unclear.length === 1, s);
ok("and the rest goes in", s.add.length === 3);
const otherDay = [led(buy("AAA", 200, 558.78, { date: "2026-12-16" }), "2026-12-16T06:00:00Z")];
ok("another day's trade is another trade", splitPaper(rows, otherDay, []).add.length === 7);
ok("a deposit typed by hand, no number", splitPaper(rows, [], [cashOf(dep(500000), NOW)]).there.length === 1);
const two = [{ ...rows[0] } as DraftCash, { ...rows[0], ref: "GBR0900009" } as DraftCash];
ok("two equal deposits, one typed: one is new", splitPaper(two, [], [cashOf(dep(500000), NOW)]).add.length === 1);
const note: DraftRow[] = [buy("AAA", 200, 558.78, { notes: "BMA note 2026-12-17 (comm+SST)" }), buy("AAA", 50, 553.01, { notes: "BMA note 2026-12-17 (comm+SST)" })];
const oneRow = [{ ...txOf(buy("AAA", 200, 558.78), NOW), notes: "BMA cashbook 17 Dec 2026, trades 90000001, 90000002 and 90000003 (56 + 28 + 116): brokerage 167.64 + FED 25.15" }];
ok("three fills kept as one row with their numbers", splitPaper(rows, oneRow, []).there.map((r) => r.ref).join() === "90000001,90000002,90000003" && splitPaper(rows, oneRow, []).unclear.length === 0);
ok("the note after the cashbook: nothing new", splitPaper(note, after, []).add.length === 0, splitPaper(note, after, []));

console.log("\nworth a second look");
const last = (s: string) => (s === "AAA" ? { date: "2026-12-16", close: 110 } : null);
const tradingDay = (x: string) => x !== "2026-12-13";
ok("a usual price on a usual day: nothing", doubts([buy("AAA", 5, 115)], old, { close: last, tradingDay }).length === 0);
ok("a price with a digit too many", /AAA closed at 110 on Wed 16 Dec, and this price is 900% above it/.test(doubts([buy("AAA", 5, 1100)], old, { close: last, tradingDay })[0] ?? ""), doubts([buy("AAA", 5, 1100)], old, { close: last, tradingDay }));
ok("an old trade at an old price is fine", doubts([buy("AAA", 5, 60, { date: "2026-06-10" })], old, { close: last, tradingDay }).length === 0);
ok("a Sunday", doubts([buy("AAA", 5, 110, { date: "2026-12-13" })], old, { close: last, tradingDay }).some((x) => /market was closed on Sun 13 Dec/.test(x)));
ok("the same trade twice", doubts([buy("AAA", 100, 100, { date: "2026-10-01" })], old, { close: last, tradingDay }).some((x) => /already on the ledger/.test(x)));

console.log("\nthe messages");
const ask = askText([buy("AAA", 50, 543.92)], effectOf([buy("AAA", 50, 543.92)], old, cash0, NOW, 15));
console.log(ask.replace(/^/gm, "      "));
ok("asks, with the cost, the shares and the cash", /^<b>Add this trade\?<\/b>/.test(ask) && /Buy 50 AAA at 543\.92 = Rs 27,243/.test(ask) && /AAA: 100 → 150 shares/.test(ask) && /Cash: Rs/.test(ask));
const askBook = askText(fresh.add, effectOf(fresh.add, [led(buy("BBB", 300, 70, { date: "2026-10-01" }), "2026-10-01T10:00:00Z")], [], NOW, 15), { left, brokerCash: 100 });
console.log(askBook.replace(/^/gm, "      "));
ok("fills at one price are one line", /Buy 200 AAA at 558\.78 = Rs [\d,]+ \(3 fills\)/.test(askBook));
const done = addedText([buy("AAA", 50, 543.92)], effectOf([buy("AAA", 50, 543.92)], old, cash0, NOW, 15), true);
ok("asks for the reason after", /Why this trade\?/.test(done));
ok("nothing a share's name could break", !/<(?!\/?b>)/.test(askBook));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
