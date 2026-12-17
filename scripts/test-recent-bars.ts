// Checks for the short price series the pages read (recentBars): what is
// read from the database, when it is read again, and what is left out.
//   npx tsx scripts/test-recent-bars.ts
import mongoose from "mongoose";
import { FeedSnapshotModel } from "../lib/models/FeedSnapshot";
import { RECENT_SESSIONS, recentBars } from "../lib/timeseries/eod-cache";

let passed = 0, failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  }
};

// A store of series standing in for the database, which counts what it gives.
const store = new Map<string, { updatedAt: Date; bars: any[] }>();
const series = (n: number, last: number) => Array.from({ length: n }, (_, i) => ({ date: `d${String(i).padStart(5, "0")}`, close: i === n - 1 ? last : 100, volume: 1, vwap: 100 }));
let asked: string[][] = [];
let cut: number[] = [];
(mongoose as any).connect = async () => mongoose;
(FeedSnapshotModel as any).find = (q: any) => ({ lean: async () => (q.key.$in as string[]).filter((k) => store.has(k)).map((key) => ({ key, updatedAt: store.get(key)!.updatedAt })) });
(FeedSnapshotModel as any).aggregate = async (stages: any[]) => {
  const keys = stages[0].$match.key.$in as string[];
  const n = stages[1].$project.bars.$slice[1] as number;
  asked.push(keys.map((k) => k.replace("eod:bars:", "")).sort());
  cut.push(n);
  return keys.map((key) => ({ key, updatedAt: store.get(key)!.updatedAt, bars: store.get(key)!.bars.slice(n) }));
};
const put = (s: string, n: number, last: number, at: string) => store.set(`eod:bars:${s}`, { updatedAt: new Date(at), bars: series(n, last) });
const lasts = (m: Map<string, any[]>) => Object.fromEntries([...m].sort().map(([s, b]) => [s, b[b.length - 1].close]));

async function main() {
  put("AAA", 5000, 11, "2026-12-16T14:00:00Z");
  put("BBB", 40, 22, "2026-12-16T14:00:00Z");
  put("EMPTY", 0, 0, "2026-12-16T14:00:00Z");

  const first = await recentBars(["AAA", "BBB", "AAA", "NONE", "EMPTY"]);
  eq("each name's last close, and nothing for a name with no series", lasts(first), { AAA: 11, BBB: 22 });
  eq("a year of a long one, all of a short one", [first.get("AAA")!.length, first.get("BBB")!.length], [RECENT_SESSIONS, 40]);
  eq("asked for once", asked, [["AAA", "BBB", "EMPTY"]]);

  asked = [];
  eq("the same again", lasts(await recentBars(["AAA", "BBB"])), { AAA: 11, BBB: 22 });
  eq("comes from memory", asked, []);

  put("AAA", 5001, 12, "2026-12-17T14:00:00Z");
  eq("after the evening's close", lasts(await recentBars(["AAA", "BBB"])), { AAA: 12, BBB: 22 });
  eq("only the changed one is read", asked, [["AAA"]]);

  store.delete("eod:bars:BBB");
  eq("a series that is gone is gone here too", lasts(await recentBars(["AAA", "BBB"])), { AAA: 12 });

  // A job over the whole exchange.
  asked = [];
  cut = [];
  for (let i = 0; i < 100; i++) put(`X${i}`, 300, i + 1, "2026-12-17T14:00:00Z");
  const all = await recentBars(["AAA", ...Array.from({ length: 100 }, (_, i) => `X${i}`)], 1);
  eq("every name of it", [all.size, all.get("X7")!.length, all.get("X99")![0].close], [101, 1, 100]);
  eq("one bar each from the database", cut, [-1]);
  const few = await recentBars(["X7"]);
  eq("which was not kept as a page's year", few.get("X7")!.length, RECENT_SESSIONS);
  eq("nothing asked for nothing", (await recentBars([])).size, 0);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main();
