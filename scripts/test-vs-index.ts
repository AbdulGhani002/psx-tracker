// Checks for the shares against the same money in the KSE-100 (lib/calculations/vs-index).
//   npx tsx scripts/test-vs-index.ts
// Every figure here is made up.
import { closeOn, flowsOf, policyGrowth, vsIndex, vsSeries } from "../lib/calculations/vs-index";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} ${detail}`);
  }
}
const near = (name: string, got: number | undefined, want: number, by = 0.01) => check(name, got != null && Math.abs(got - want) <= by, `got ${got} want ${want}`);

const bars = [
  { date: "2026-03-02", close: 100 },
  { date: "2026-03-03", close: 110 },
  { date: "2026-03-06", close: 99 },
];
const txs = [
  { symbol: "AAA", type: "BUY", date: "2026-03-02", netAmount: 1000 },
  { symbol: "BBB", type: "BUY", date: "2026-03-02", netAmount: 500 },
  { symbol: "BBB", type: "SELL", date: "2026-03-03", netAmount: 600 },
  { symbol: "AAA", type: "BONUS", date: "2026-03-03", netAmount: 0 },
  { symbol: "AAA", type: "DIVIDEND", date: "2026-03-05", netAmount: 110 },
];

const flows = flowsOf(txs);
check("a bonus moves no money", flows.length === 4, JSON.stringify(flows));
check("money in is above zero, money back below", flows.filter((f) => f.rupees > 0).length === 2 && flows.filter((f) => f.rupees < 0).length === 2);

near("the close of a day with none is the one before", closeOn(bars, "2026-03-05"), 110);
near("a day before the series takes its first close", closeOn(bars, "2026-01-01"), 100);
near("a day after it takes its last", closeOn(bars, "2026-12-01"), 99);

const steps = [{ from: "2026-01-01", rate: 10 }, { from: "2026-03-04", rate: 20 }];
const grown = policyGrowth("2026-03-02", "2026-03-06", steps);
near("interest is added daily, at each day's rate", grown("2026-03-02"), Math.pow(1 + 10 / 36500, 2) * Math.pow(1 + 20 / 36500, 2), 1e-12);
near("nothing is earned on the last day", grown("2026-03-06"), 1, 1e-12);
near("nor after it", grown("2026-04-06"), 1, 1e-12);

const v = vsIndex({ txs, values: new Map([["AAA", 1050]]), bars, steps })!;
const row = (s: string) => v.rows.find((r) => r.symbol === s)!;
// AAA: 1,000 in, 110 back, worth 1,050: 160 made. The index: 10 units less
// 1 for the dividend, 9 at 99 = 891, against 890 net: 1 made.
near("a share's gain counts its dividends", row("AAA").gain, 160);
near("the index gives the dividend back too", row("AAA").index, 1);
// BBB: 500 in, 600 back. The index: 5 units less 600/110, at 99.
near("a share sold keeps its gain", row("BBB").gain, 100);
near("and is measured to the last close", row("BBB").index, (5 - 600 / 110) * 99 + 100);
near("ahead is the difference", v.ahead, v.gain - v.index);
near("the total is the sum of the shares", v.gain, 260);
check("best against the index first", v.rows[0].symbol === "AAA", JSON.stringify(v.rows));
near("the money paid in is the buys alone", row("AAA").paid, 1000);
check("from the first buy to the index's last close", v.from === "2026-03-02" && v.to === "2026-03-06");
const saved = 1500 * (grown("2026-03-02") - 1) - 600 * (grown("2026-03-03") - 1) - 110 * (grown("2026-03-05") - 1);
near("the policy rate earns on what is in", v.policy, saved, 1e-9);

const without = vsIndex({ txs, values: new Map([["AAA", 1050]]), bars, steps, skip: new Set(["AAA"]) })!;
check("a share with no price is left out of both sides", without.rows.length === 1 && Math.abs(without.gain - 100) < 0.01);
check("no trades, nothing to compare", vsIndex({ txs: [], values: new Map(), bars, steps }) === null);
check("no index, nothing to compare", vsIndex({ txs, values: new Map(), bars: [], steps }) === null);

const line = vsSeries([{ date: "2026-03-02", value: 1500 }, { date: "2026-03-03", value: 1020 }, { date: "2026-03-06", value: 1050 }], flows, bars);
near("the first day has made nothing", line[0].shares, 0);
near("nor has the index", line[0].index, 0);
near("the day of the sale", line[1].shares, 1020 - 900);
near("the index that day", line[1].index, (15 - 600 / 110) * 110 - 900);
near("the line ends at the shares' gain", line[2].shares, v.gain);
near("and at the index's", line[2].index, v.index);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
