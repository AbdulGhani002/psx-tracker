// Trades typed to the Telegram bot: lib/telegram/trade-text.
// Run: npx tsx scripts/test-telegram-trades.ts
import { parseTyped, takeDate, tradeDay, type TypedContext, type TypedRow } from "../lib/telegram/trade-text";

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, extra: unknown = "") => {
  cond ? (pass++, console.log(`  ok   ${label}`)) : (fail++, console.log(`  FAIL ${label}  ${typeof extra === "string" ? extra : JSON.stringify(extra)}`));
};

const CLOSE: Record<string, number> = { MEBL: 543.92, MUREB: 908.4, PAKT: 1500, AHCL: 15.8, HUBC: 217, CASH: 12, SYS: 120, AGICR2: 3.5 };
const ctx: TypedContext = { today: "2026-12-17", known: (s) => s in CLOSE, close: (s) => CLOSE[s] ?? null };
const read = (t: string) => parseTyped(t, ctx);
const one = (t: string): any => {
  const r = read(t);
  return r.rows.length === 1 && r.problems.length === 0 ? r.rows[0] : { none: r };
};
const trade = (t: string, side: string, symbol: string, shares: number, price: number, date: string | null = null, reason = "") => {
  const r = one(t) as Extract<TypedRow, { kind: "trade" }>;
  ok(`"${t}"`, r.kind === "trade" && r.side === side && r.symbol === symbol && r.shares === shares && r.price === price && r.date === date && r.reason === reason, r);
};

console.log("trades as people type them");
trade("MEBL 50 543.92", "BUY", "MEBL", 50, 543.92);
trade("mebl 50 543.92", "BUY", "MEBL", 50, 543.92);
trade("buy 50 MEBL @ 543.92", "BUY", "MEBL", 50, 543.92);
trade("Bought 50 shares of MEBL at Rs 543.92", "BUY", "MEBL", 50, 543.92);
trade("sell MEBL 50 550", "SELL", "MEBL", 50, 550);
trade("MEBL sell 50 @550", "SELL", "MEBL", 50, 550);
trade("sold 1,200 AHCL @ 15.9", "SELL", "AHCL", 1200, 15.9);
trade("MEBL 50 550 sell", "SELL", "MEBL", 50, 550);
trade("PAKT 10 x 1,500", "BUY", "PAKT", 10, 1500);
trade("PAKT 10x1500", "BUY", "PAKT", 10, 1500);
trade("PAKT 10@1500", "BUY", "PAKT", 10, 1500);
trade("AGICR2 100 3.5", "BUY", "AGICR2", 100, 3.5);
trade("MEBL 50 543.92 27,196", "BUY", "MEBL", 50, 543.92);

console.log("\nthe two numbers the other way round");
trade("MEBL 543.92 50", "BUY", "MEBL", 50, 543.92);
trade("PAKT 1500 10", "BUY", "PAKT", 10, 1500);
trade("AHCL 15.8 1000", "BUY", "AHCL", 1000, 15.8);
trade("buy MEBL at 543.92 50", "BUY", "MEBL", 50, 543.92);
trade("MEBL 500 543.92", "BUY", "MEBL", 500, 543.92);
trade("MEBL 540 545", "BUY", "MEBL", 540, 545); // both could be the price: as typed

console.log("\ndays");
trade("MEBL 50 543.92 yesterday", "BUY", "MEBL", 50, 543.92, "2026-12-16");
trade("16 dec MEBL 50 543.92", "BUY", "MEBL", 50, 543.92, "2026-12-16");
trade("sold 50 MEBL at 550 on 16/12/2026", "SELL", "MEBL", 50, 550, "2026-12-16");
trade("MEBL 50 543.92 16-12-26", "BUY", "MEBL", 50, 543.92, "2026-12-16");
trade("2026-12-15 MEBL 50 543.92", "BUY", "MEBL", 50, 543.92, "2026-12-15");
trade("MEBL 50 543.92 Dec 14 2026", "BUY", "MEBL", 50, 543.92, "2026-12-14");
trade("MEBL 50 543.92 monday", "BUY", "MEBL", 50, 543.92, "2026-12-14");
trade("30 dec MEBL 50 543.92", "BUY", "MEBL", 50, 543.92, "2025-12-30"); // not come yet this year
ok("a day that is none", read("31/02/2026 MEBL 50 543.92").problems[0]?.includes("is not a day"), read("31/02/2026 MEBL 50 543.92"));
ok("a day to come", read("MEBL 50 543.92 20/12/2026").problems[0]?.includes("has not come yet"));
const block = read("16 dec:\nMEBL 50 543.92\nMUREB 5 908.4\n15 dec\nsell HUBC 100 217");
ok("a day above its trades", block.rows.map((r) => r.date).join() === "2026-12-16,2026-12-16,2026-12-15", block);
ok("takeDate leaves the rest", takeDate("16 dec MEBL 50 543.92", ctx.today).rest === "MEBL 50 543.92");
ok("a price is not a day", takeDate("MEBL 50 543.92", ctx.today).date === null);

console.log("\nseveral at once");
ok("lines", read("MEBL 50 543.92\nsell PAKT 10 1500\ndeposit 20000").rows.length === 3);
ok("commas between trades", read("MEBL 50 543.92, MUREB 5 908.4").rows.map((r: any) => r.symbol).join() === "MEBL,MUREB");
ok("order kept", read("deposit 200000\nMEBL 50 543.92").rows.map((r) => r.kind).join() === "cash,trade");

console.log("\nthe reason after it");
trade("MEBL 50 543.92 cheap after the results", "BUY", "MEBL", 50, 543.92, null, "cheap after the results");
trade("MEBL 50 543.92 - 10% yield, will hold 3 years", "BUY", "MEBL", 50, 543.92, null, "10% yield, will hold 3 years");
trade("sell MEBL 50 550: need the cash before I buy PAKT", "SELL", "MEBL", 50, 550, null, "need the cash before I buy PAKT");
trade("MEBL 50 543.92 might sell half at 600", "BUY", "MEBL", 50, 543.92, null, "might sell half at 600");
trade("MEBL 50 543.92 each", "BUY", "MEBL", 50, 543.92);

console.log("\ncharges");
ok("a fee given", (one("MEBL 50 543.92 fee 46.91") as any).fees === 46.91, one("MEBL 50 543.92 fee 46.91"));
ok("none given", (one("MEBL 50 543.92") as any).fees === null);

console.log("\ncash");
const cash = (t: string, type: string, amount: number, date: string | null = null) => {
  const r = one(t) as Extract<TypedRow, { kind: "cash" }>;
  ok(`"${t}"`, r.kind === "cash" && r.type === type && r.amount === amount && r.date === date, r);
};
cash("deposit 200000", "DEPOSIT", 200000);
cash("deposited 200k yesterday", "DEPOSIT", 200000, "2026-12-16");
cash("cash in 1.5 lac", "DEPOSIT", 150000);
cash("Deposit Rs 50,000/-", "DEPOSIT", 50000);
cash("withdraw 50000", "WITHDRAWAL", 50000);
cash("withdrew 2 lakh on 15 dec", "WITHDRAWAL", 200000, "2026-12-15");
ok("no amount: not a deposit", read("I will deposit later").rows.length === 0 && read("I will deposit later").problems.length === 0);

console.log("\nwhat it asks about");
ok("no price", read("MEBL 50").problems[0] === "MEBL: I need the shares and the price, for example: MEBL 50 543.92", read("MEBL 50"));
ok("unknown share", read("MBL 50 543.92").problems[0] === "“MBL” is not a share I know", read("MBL 50 543.92"));
ok("part shares", read("MEBL 50.5 543.92").problems[0]?.includes("whole number"), read("MEBL 50.5 543.92"));
ok("too many numbers", read("MEBL 50 543.92 12").problems[0]?.includes("3 numbers"), read("MEBL 50 543.92 12"));

console.log("\nwhat is not a trade");
for (const t of ["hello", "what is the price of MEBL", "I think MEBL will go to 600 after the results in 2 weeks", "thanks", "undo", "cheap after results, 10% yield", "ok done 👍"]) ok(`"${t}"`, read(t).rows.length === 0 && read(t).problems.length === 0, read(t));

console.log("\nthe trading day of a trade with none given");
const H = new Set(["2026-12-25"]);
ok("after the open", tradeDay(new Date("2026-12-17T06:00:00Z"), H) === "2026-12-17");
ok("before the open: the day before", tradeDay(new Date("2026-12-17T02:00:00Z"), H) === "2026-12-16");
ok("late at night, past midnight in Karachi", tradeDay(new Date("2026-12-17T20:30:00Z"), H) === "2026-12-17");
ok("Saturday: Friday", tradeDay(new Date("2026-12-19T09:00:00Z"), H) === "2026-12-18");
ok("a holiday: the day before it", tradeDay(new Date("2026-12-25T09:00:00Z"), H) === "2026-12-24");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
