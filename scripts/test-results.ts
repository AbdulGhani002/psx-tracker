// Checks for company results by period: the exchange's Quarterly table, the
// letter the board sends, and the message (lib/calculations/results).
//   npx tsx scripts/test-results.ts
// The page is PTL's (GET dps.psx.com.pk/company/PTL) saved on 2 Oct 2026. The
// letters are made up around figures the exchange lists.
import { readFileSync } from "node:fs";
import { mergeAnnual, parseQuarters } from "../lib/prices/fundamentals";
import { letterResult, mergeResults, periodEnd, periodOf, periodsBefore, printsLastYear, profitLine, resultMessage, rupees, trailingEps, type Result } from "../lib/calculations/results";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} ${detail}`);
  }
}
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

// --- the table
const quarters = parseQuarters(readFileSync(new URL("./fixtures/company-PTL.html", import.meta.url), "utf8"));
eq("four quarters, none of them the fourth", [quarters.length, quarters.some((q) => q.quarter === 4)], [4, false]);
eq("the year is the one the quarter belongs to", quarters.map((q) => `${q.fiscalYear}-${q.quarter}`), ["2026-3", "2026-2", "2026-1", "2025-3"]);
const q1 = quarters.find((q) => q.fiscalYear === 2026 && q.quarter === 1)!;
eq("profit in thousands, and the EPS", [q1.profit, q1.eps], [285902, 1.68]);
check("sales come along", (q1.sales ?? 0) > q1.profit!, String(q1.sales));
eq("a page without the table has none", parseQuarters("<html><body>nothing</body></html>"), []);

// --- the years beside it
const y = (fiscalYear: number, eps: number | null) => ({ fiscalYear, eps, profitAfterTax: eps, netMarginPct: null, revenue: null });
const short = (rows: Array<{ fiscalYear: number; eps: number | null }>) => rows.map((a) => [a.fiscalYear, a.eps]);
eq("a year the page drops stays, a restated one is replaced", short(mergeAnnual([y(2025, 5), y(2024, 4), y(2023, 3), y(2022, 2)], [y(2026, 6), y(2025, 5.1), y(2024, 4), y(2023, 3)])), [[2026, 6], [2025, 5.1], [2024, 4], [2023, 3], [2022, 2]]);
eq("a year without figures yet changes nothing", short(mergeAnnual([y(2025, 5)], [y(2026, null), y(2025, null)])), [[2025, 5]]);
eq("a first reading, and a page without the table", [short(mergeAnnual(undefined, [y(2024, 4), y(2025, 5)])), mergeAnnual([y(2025, 5)], undefined).length], [[[2025, 5], [2024, 4]], 1]);

// --- the periods
eq("a June year: first quarter", periodEnd({ fiscalYear: 2027, quarter: 1 }, 6), "2026-09-30");
eq("second", periodEnd({ fiscalYear: 2027, quarter: 2 }, 6), "2026-12-31");
eq("third", periodEnd({ fiscalYear: 2027, quarter: 3 }, 6), "2027-03-31");
eq("the year itself", periodEnd({ fiscalYear: 2026, quarter: 4 }, 6), "2026-06-30");
eq("a December year: third quarter", periodEnd({ fiscalYear: 2026, quarter: 3 }, 12), "2026-09-30");
eq("the year", periodEnd({ fiscalYear: 2026, quarter: 4 }, 12), "2026-12-31");
eq("a September year: first quarter", periodEnd({ fiscalYear: 2027, quarter: 1 }, 9), "2026-12-31");
for (const ye of [3, 6, 9, 12]) for (const quarter of [1, 2, 3, 4]) eq(`there and back, year end ${ye}, quarter ${quarter}`, periodOf(periodEnd({ fiscalYear: 2026, quarter }, ye), ye), { fiscalYear: 2026, quarter });
eq("a month no quarter ends in", periodOf("2026-08-31", 6), null);
eq("a letter of late October, June year", periodsBefore("2026-10-29", 6), [{ fiscalYear: 2027, quarter: 1 }, { fiscalYear: 2026, quarter: 4 }]);
eq("a letter of late August, December year", periodsBefore("2026-08-27", 12), [{ fiscalYear: 2026, quarter: 2 }, { fiscalYear: 2026, quarter: 1 }]);
eq("a letter of 1 January can be for the quarter just over", periodsBefore("2027-01-01", 6)[0], { fiscalYear: 2027, quarter: 2 });

// --- keeping them
const r = (fiscalYear: number, quarter: number, profit: number | null, eps: number | null): Result => ({ fiscalYear, quarter, profit, eps, sales: null });
const first = mergeResults([], [r(2026, 3, 900, 0.9), r(2026, 2, 800, 0.8), r(2027, 1, null, null)], "2026-10-01T10:00:00Z", 6);
eq("a first reading is history, not news", first.map((x) => x.seenAt), [null, null]);
eq("an empty period is not kept", first.some((x) => x.fiscalYear === 2027), false);
const second = mergeResults(first, [r(2027, 1, 1100, 1.1), r(2026, 3, 910, 0.91), r(2024, 4, 5, 0.1)], "2026-10-29T10:00:00Z", 6);
eq("newest first", second.map((x) => `${x.fiscalYear}-${x.quarter}`), ["2027-1", "2026-3", "2026-2", "2024-4"]);
eq("a new period gets the time it appeared", second[0].seenAt, "2026-10-29T10:00:00Z");
eq("a restated one changes quietly", [second[1].profit, second[1].seenAt], [910, null]);
eq("an old year turning up late is not news", second[3].seenAt, null);
const letterFirst = mergeResults(first, [{ ...r(2027, 1, 1099, 1.1), source: "letter" }], "2026-10-28T10:00:00Z", 6);
const thenTable = mergeResults(letterFirst, [r(2027, 1, 1100, 1.1)], "2026-10-29T19:00:00Z", 6);
eq("the table replaces the letter's figures, and sends nothing again", [thenTable[0].source, thenTable[0].profit, thenTable[0].seenAt], ["psx", 1100, "2026-10-28T10:00:00Z"]);

// --- the last twelve months
const years = [r(2027, 1, 1, 1.79), r(2026, 4, 1, 7.82), r(2026, 1, 1, 1.68), r(2026, 2, 1, 2.5)];
eq("the year, this quarter in, last year's out", trailingEps(years, { fiscalYear: 2027, quarter: 1 }), 7.93);
eq("a full year is itself", trailingEps(years, { fiscalYear: 2026, quarter: 4 }), 7.82);
eq("a quarter missing leaves it unsaid", trailingEps(years, { fiscalYear: 2027, quarter: 2 }), null);

// --- the letter
const ptl = { profit: 282561, eps: 1.68 };
const letter = `PANTHER TYRES LIMITED
Condensed interim statement of profit or loss
                                   September 30, 2026    September 30, 2025
Revenue from contracts - net            9,812,004,118        9,105,331,902
Profit before taxation                    498,200,310          470,114,887
Profit after taxation                     301,289,411          282,561,203
Earnings per share - basic and diluted           1.79                 1.68`;
eq("rupees, both of last year's figures on file", letterResult([letter], ptl, 168_000_000), { profit: 301289, eps: 1.79, how: "figures" });
check("last year's profit is on the page", printsLastYear(letter, ptl));
eq("not the wrong year's", letterResult([letter], { profit: 240100, eps: 1.43 }, 168_000_000, true), null);
eq("a cover page has nothing", letterResult(["Dear Sir, the Board met on 28 October 2026 at 11:00 a.m."], ptl, 168_000_000, true), null);
const spaced = letter.replace("301,289,411", "301, 289,411").replace("282,561,203", "282,561, 203").replace("1.79", "1,79");
eq("a scan's spaces and commas", letterResult([spaced], ptl, 168_000_000), { profit: 301289, eps: 1.79, how: "figures" });

const mebl = { profit: 21061990, eps: 11.7 };
const bank = `Profit after taxation        25,653,854    21,061,990
Earnings per share - basic        14.20         41.70
Earnings per share - diluted      14.13         11.64`;
eq("thousands, last year's EPS misread: this year's still fits its profit", letterResult([bank], mebl, 1_807_096_448), { profit: 25653854, eps: 14.2, how: "figures" });
eq("the diluted row alone is not taken", letterResult([bank.split("\n").filter((l) => !/basic/.test(l)).join("\n")], mebl, 1_807_096_448, true), null);
eq("millions", letterResult(["Profit for the year    24,467    19,079\nEarnings per share - basic and diluted  18.86   14.71"], { profit: 19079478, eps: 14.71 }, 1_297_154_400), { profit: 24467000, eps: 18.86, how: "figures" });

const loss = `Loss after taxation   (2,881,303)   17,737,174
Loss per share - basic and diluted   (0.68)   4.21`;
eq("a loss in brackets", letterResult([loss], { profit: 17737174, eps: 4.21 }, 4_216_967_470), { profit: -2881303, eps: -0.68, how: "figures" });
const prose = "The Company made a profit after tax of Rs. 301,289,411 as against Rs. 282,561,203 last year, an EPS of Rs. 1.79 against Rs. 1.68.";
eq("a sentence is not a table", letterResult([prose], ptl, 168_000_000, true), null);
eq("two equal numbers are not two years", letterResult(["Profit after taxation  282,561,203  282,561,203\nEarnings per share  1.68  1.68"], ptl, 168_000_000, true), null);

const profitOnly = "Profit after taxation    301,289,411    282,561,203";
eq("the profit on one page, no EPS read: not enough", letterResult([profitOnly], ptl, 168_000_000, true), null);
eq("nor the same page read twice", letterResult([`${profitOnly}\n${profitOnly}`], ptl, 168_000_000, true), null);
eq("on two pages it is, with the EPS worked out", letterResult([profitOnly, `Equity\n${profitOnly}`], ptl, 168_000_000), { profit: 301289, eps: 1.79, how: "twice" });

const was = { profit: 1_000_000, eps: 10 };
const bothRestated = "Profit after taxation   1,200,000,000   990,000,000\nEarnings per share - basic and diluted   12.00   9.90";
eq("both restated a little: only once every page is read", [letterResult([bothRestated], was, 100_000_000), letterResult([bothRestated], was, 100_000_000, true)], [null, { profit: 1200000, eps: 12, how: "restated" }]);
eq("and never off the group's page", letterResult([`Consolidated statement of profit or loss\n${bothRestated}`], was, 100_000_000, true), null);
eq("an unconsolidated page says that word too", letterResult([`Un-consolidated statement of profit or loss\n${bothRestated}`], was, 100_000_000, true)?.eps, 12);
eq("the group's own figures are too far off", letterResult(["Profit after taxation   1,900,000,000   1,400,000,000\nEarnings per share   19.00   14.00"], was, 100_000_000, true), null);
eq("last year not on file: nothing to check against", letterResult([letter], { profit: null, eps: null }, 168_000_000, true), null);

// --- the message
eq("millions and billions", [rupees(301289), rupees(44480631), rupees(8500)], ["Rs 301 million", "Rs 44.48 billion", "Rs 8.5 million"]);
eq("up", profitLine(301289, 282561), "Profit Rs 301 million, up 6.6% from Rs 283 million a year before");
eq("down", profitLine(943616, 1001079), "Profit Rs 944 million, down 5.7% from Rs 1.00 billion a year before");
eq("the same", profitLine(1001000, 1000000), "Profit Rs 1.00 billion, about the same as Rs 1.00 billion a year before");
eq("ten times and more", profitLine(1200000, 100000), "Profit Rs 1.20 billion, 12 times Rs 100 million a year before");
eq("a loss after a profit", profitLine(-2881303, 17737174), "Loss Rs 2.88 billion, against a profit of Rs 17.74 billion a year before");
eq("a profit after a loss", profitLine(50000, -20000), "Profit Rs 50.0 million, against a loss of Rs 20.0 million a year before");
eq("no year before", profitLine(50000, null), "Profit Rs 50.0 million");

const base = { symbol: "PTL", period: { fiscalYear: 2027, quarter: 1 }, end: "2026-09-30", now: r(2027, 1, 301289, 1.79), then: r(2026, 1, 282561, 1.68), trailing: 7.93, price: 39.65 };
eq("the whole message", resultMessage({ ...base, dividend: { rsPerShare: 1.5, bookClosure: "2026-11-20" } }), [
  "📑 <b>PTL results, quarter to 30 Sep 2026</b>",
  "   Profit Rs 301 million, up 6.6% from Rs 283 million a year before",
  "   EPS Rs 1.79, was Rs 1.68",
  "   Dividend Rs 1.50 a share, book closure 20 Nov 2026",
  "   Last 12 months: EPS Rs 7.93, and at Rs 39.65 the share costs 5.0 times that",
].join("\n"));
check("a year says year", resultMessage({ ...base, period: { fiscalYear: 2026, quarter: 4 }, end: "2026-06-30", dividend: null }).includes("year to 30 Jun 2026"));
check("no dividend is said only when the letter was read", resultMessage({ ...base, dividend: { rsPerShare: null, bookClosure: null } }).includes("No dividend") && !resultMessage({ ...base, dividend: null }).includes("ividend"));
check("a loss over the year has no multiple", !resultMessage({ ...base, trailing: -2, dividend: null }).includes("times"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
