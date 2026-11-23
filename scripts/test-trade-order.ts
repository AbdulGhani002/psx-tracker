// Trades in the order they happened (lib/calculations/holding inTradeOrder):
// a ledger read newest first, or a day typed out of order, gives the same
// position as one read in order.
//
//   npx tsx scripts/test-trade-order.ts

import { deriveFromTransactions, heldAndSold, inTradeOrder, moneyAtWork } from "../lib/calculations/holding";
import { buildLots } from "../lib/calculations/lots";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, got?: unknown) {
  if (cond) { pass++; console.log("PASS ", name, got ?? ""); }
  else { fail++; console.log("FAIL ", name, got ?? ""); }
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

let made = 0;
const row = (type: string, date: string, shares: number, price: number, fees = 0) => {
  made += 1000;
  const gross = Math.abs(shares) * price;
  return { _id: `r${made}`, symbol: "PPL", type, date: new Date(date + "T00:00:00Z"), shares, pricePerShare: price, totalAmount: gross, fees, netAmount: type === "SELL" ? gross - fees : gross + fees, ratio: "", createdAt: new Date(Date.parse("2026-11-18T06:00:00Z") + made) } as any;
};

// PPL as on the ledger: 50 held, then on 18 Nov a buy of 50 and sales of 100.
const ppl = [
  row("BUY", "2026-10-30", 50, 214.23, 12.07),
  row("BUY", "2026-11-18", 50, 223.35),
  row("SELL", "2026-11-18", -50, 223.15, 19.25),
  row("SELL", "2026-11-18", -4, 223.1, 1.54),
  row("SELL", "2026-11-18", -1, 223.1, 0.38),
  row("SELL", "2026-11-18", -12, 223.1, 4.62),
  row("SELL", "2026-11-18", -30, 223.1, 11.55),
  row("SELL", "2026-11-18", -3, 223.15, 1.15),
];
const newestFirst = [...ppl].reverse();

const inOrder = deriveFromTransactions(ppl);
const readBack = deriveFromTransactions(newestFirst);
check("read in order: nothing left", inOrder.shares === 0, inOrder.shares);
check("read newest first: nothing left either", readBack.shares === 0, readBack.shares);
check("the same profit both ways", near(inOrder.realizedPL, readBack.realizedPL), [inOrder.realizedPL, readBack.realizedPL]);
check("the buy goes before the day's sales", inTradeOrder(newestFirst)[1].type === "BUY", inTradeOrder(newestFirst).map((t) => t.type));

const typedOut = [ppl[0], { ...ppl[2], createdAt: new Date("2026-11-18T05:00:00Z"), shares: -100 }, ppl[1]];
check("a day typed out of order: the sale waits for the buy", deriveFromTransactions(typedOut).shares === 0, deriveFromTransactions(typedOut).shares);

const held = heldAndSold(newestFirst);
check("shares held and sold, newest first", held.held.shares === 0 && held.sold.shares === 100, [held.held.shares, held.sold.shares]);

let lots: ReturnType<typeof buildLots> | null = null;
try { lots = buildLots("PPL", newestFirst); } catch { lots = null; }
check("lots for tax, newest first: every sale matched", !!lots && lots.openLots.length === 0 && lots.disposals.reduce((s, d) => s + d.shares, 0) === 100, lots?.disposals.length);

const asOf = new Date("2026-11-23T00:00:00Z");
const w1 = moneyAtWork(ppl, asOf), w2 = moneyAtWork(newestFirst, asOf);
check("money at work the same both ways", near(w1.average, w2.average) && w1.daysHeld === w2.daysHeld, [w1.average, w2.average]);

const plain = [row("BUY", "2026-01-05", 100, 10), row("SELL", "2026-03-05", -40, 12), row("BUY", "2026-03-05", 10, 11)];
check("a sale held for on a day with shares enough keeps its place", inTradeOrder(plain).map((t) => t.type).join() === "BUY,SELL,BUY");

console.log("\n" + pass + " passed, " + fail + " failed");
if (fail > 0) process.exit(1);
