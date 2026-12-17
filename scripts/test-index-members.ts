// Checks for what the app reads from the exchange's index pages now that its
// market-watch board is closed: who is in the KMI indices, and how many of
// the KSE-100's names rose each session.
//   npx tsx scripts/test-index-members.ts
import { breadthBySession, scoreBreadth } from "../lib/calculations/regime";
import { displaySector, sectorKey } from "../lib/calculations/sectors";
import { INDEX_CODES, indexLabel, kmiStatus, type IndexCode } from "../lib/prices/index-members";
import { parseIndexConstituents } from "../lib/timeseries/dps-indices";

let passed = 0, failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  }
};

// The page as the exchange writes it: the symbol and the numbers in data-order.
const cell = (v: string | number) => `<td data-order="${v}">${v}</td>`;
const row = (s: string, price: number) => `<tr>${cell(s)}<td>${s} Limited</td>${cell(price - 1)}${cell(price)}${cell(1)}${cell(1)}<td>2.50%</td>${cell(3)}${cell(1000)}${cell(5)}${cell(9)}</tr>`;
const page = `<table><thead><tr><th>SYMBOL</th></tr></thead><tbody>${row("AAA", 50)}${row("BBB", 20)}</tbody></table>`;
eq("the page's shares", parseIndexConstituents(page).map((r) => [r.symbol, r.current]), [["AAA", 50], ["BBB", 20]]);

const lists = (o: Partial<Record<IndexCode, string[]>>) => new Map(Object.entries(o).map(([k, v]) => [k as IndexCode, new Set(v)]));
const both = lists({ KMI30: ["AAA"], KMIALLSHR: ["AAA", "BBB"] });
eq("in the KMI-30", kmiStatus("AAA", both), { inKmi30: true, inKmiAllShare: true, compliant: true });
eq("in the All-Share only", kmiStatus("BBB", both), { inKmi30: false, inKmiAllShare: true, compliant: true });
eq("in neither", kmiStatus("CCC", both), { inKmi30: false, inKmiAllShare: false, compliant: false });
const half = lists({ KMI30: ["AAA"] });
eq("All-Share not read yet: a KMI-30 share still passes", kmiStatus("AAA", half).compliant, true);
eq("and any other is not known", kmiStatus("CCC", half).compliant, null);
eq("nothing read, nothing known", kmiStatus("AAA", lists({})).compliant, null);
eq("names", INDEX_CODES.map(indexLabel), ["KSE-100", "KSE-30", "KMI-30", "KMI All-Share"]);

// Four sessions of four names; D did not trade on d3.
const closes = (o: Record<string, number>) => new Map(Object.entries(o));
const days = ["d1", "d2", "d3", "d4"];
const names = [closes({ d1: 10, d2: 11, d3: 12, d4: 11 }), closes({ d1: 10, d2: 9, d3: 10, d4: 9 }), closes({ d1: 5, d2: 6, d3: 6, d4: 7 }), closes({ d1: 8, d2: 9, d4: 10 })];
const b = breadthBySession(days, names, 2);
eq("each session's share of risers", b.map((x) => [x.date, Math.round(x.advancePct), x.moved]), [["d2", 75, 4], ["d3", 100, 2], ["d4", 33, 3]]);
eq("a session with too few moving is left out", breadthBySession(days, names, 4).map((x) => x.date), ["d2"]);
eq("no days, no sessions", breadthBySession([], names, 1), []);
eq("the score's wording", scoreBreadth(57.4, 10), { score: 1, reading: "57% of moving KSE-100 names advancing averaged over 10 sessions" });

eq("one sector however it is written", [sectorKey("Commercial  Banks"), sectorKey("COMMERCIAL BANKS")], ["COMMERCIAL BANKS", "COMMERCIAL BANKS"]);
eq("and how it is shown", displaySector("OIL &amp; GAS EXPLORATION COMPANIES"), "Oil & Gas Exploration Companies");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
