// Checks for loading a backup back, and for the reminder about the copies
// (lib/calculations/backup).
//   npx tsx scripts/test-backup.ts
import { claimed, copiesLate, faults, rowsIn, sameShape, standIns, type Row } from "../lib/calculations/backup";
import { HoldingModel } from "../lib/models/Holding";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} ${detail}`);
  }
}
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const pairs = (m: Map<string, string>) => [...m];

const holding = { name: "Holding", unique: "symbol" };
const settings = { name: "AppSettings", one: true };
const trades = { name: "CashEntry" };

// --- what is a backup file at all
const isFile = (v: unknown) => rowsIn(v) !== null;
eq("a backup file", isFile({ Holding: [{ symbol: "AAA" }], CashEntry: [] }), true);
eq("nothing in it", isFile({}), true);
eq("no file", [undefined, null, "x", 5, [], [[]]].map(isFile), [false, false, false, false, false, false]);
eq("a collection that is no list", isFile({ Holding: { symbol: "AAA" } }), false);
eq("a row that is no row", [{ Holding: [{}, 0] }, { Holding: [null] }, { Holding: [[]] }, { Holding: [{}], CashEntry: ["x"] }].map(isFile), [false, false, false, false]);
eq("more rows than an account has", [isFile({ AlertLog: Array(100_000).fill({}) }), isFile({ AlertLog: Array(60_000).fill({}), Transaction: Array(40_001).fill({}) })], [true, false]);

// --- a file that cannot load
eq("a sound file", faults(holding, [{ _id: "1", symbol: "AAA" }, { _id: "2", symbol: "BBB" }]), []);
eq("the same id twice", faults(trades, [{ _id: "1" }, { _id: "1" }]).length, 1);
eq("the same share twice", faults(holding, [{ _id: "1", symbol: "AAA" }, { _id: "2", symbol: "aaa" }]), ['Holding: duplicate symbol "aaa"']);
eq("blanks do not collide", faults({ name: "Transaction", unique: "warrantNo" }, [{ _id: "1", warrantNo: null }, { _id: "2" }, { _id: "3", warrantNo: "" }]), []);
eq("two settings rows", faults(settings, [{ _id: "1" }, { _id: "2" }]), ["AppSettings: expected at most 1 document, found 2"]);

// --- a merge into an account that has its own rows
eq("the same id is the same row", pairs(standIns(holding, [{ _id: "1", symbol: "AAA" }], [{ _id: "1", symbol: "AAA" }])), []);
eq("the same share under another id", pairs(standIns(holding, [{ _id: "9", symbol: "AAA" }], [{ _id: "1", symbol: "AAA" }, { _id: "2", symbol: "BBB" }])), [["1", "9"]]);
eq("the one settings row, whatever its id", pairs(standIns(settings, [{ _id: "9" }], [{ _id: "1" }])), [["1", "9"]]);
eq("an id the file gives to another row is not taken", pairs(standIns(holding, [{ _id: "2", symbol: "AAA" }], [{ _id: "1", symbol: "AAA" }, { _id: "2", symbol: "BBB" }])), []);
eq("rows with no name of their own go by id alone", pairs(standIns(trades, [{ _id: "9" }], [{ _id: "1" }])), []);

const moved = new Map([["p1", "p9"]]);
eq("a row is the account's own", claimed({ _id: "1", userId: "other", symbol: "AAA" }, "me", moved), { _id: "1", userId: "me", symbol: "AAA" });
eq("and follows its portfolio", claimed({ _id: "1", portfolioId: "p1" }, "me", moved).portfolioId, "p9");
eq("a portfolio with no twin keeps its id", claimed({ _id: "1", portfolioId: "p2" }, "me", moved).portfolioId, "p2");
eq("none stays none", claimed({ _id: "1", portfolioId: "" }, "me", moved).portfolioId, "");

// --- a row comes back as it was, and not with the blanks its schema fills in
const byKey = (v: any): any => (Array.isArray(v) ? v.map(byKey) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, byKey(v[k])])) : v);
const read = (row: Row) => sameShape(new HoldingModel(row).toObject({ minimize: false }), row) as any;
const row: Row = {
  _id: "65f0000000000000000000a1", userId: "me", symbol: "AAA", name: "A Limited", sector: "Cement", currentShares: 5, notes: "",
  trackedMetrics: [{ name: "Margin", green: "over 20%" }], plan: { fvLow: 10, cumOcf3y: null }, dividendOverride: {}, createdAt: "2026-01-02T03:04:05.000Z",
};
const back = read(row);
eq("the row of the file, field for field", byKey(JSON.parse(JSON.stringify(back))), byKey(row));
check("its id is an id again and its date a date", typeof back._id !== "string" && back.createdAt instanceof Date);
eq("a field the schema does not know is dropped", read({ ...row, oddity: 1, plan: { fvLow: 10, oddity: 1 } }).plan, { fvLow: 10 });
check("a row with no id is left for the database to number", !("_id" in read({ userId: "me", symbol: "AAA" })));

// --- the reminder
const copy = (at: string) => ({ file: "x.archive.gz", bytes: 1, at });
const fresh = copy("2026-12-16T22:30:00Z"); // 3:30 on the 17th in Karachi
eq("both fresh", copiesLate("2026-12-17", { server: fresh, pc: fresh }), []);
eq("never made: nothing to miss", copiesLate("2026-12-17", { server: null, pc: null }), []);
const late = copiesLate("2026-12-22", { server: copy("2026-12-21T22:30:00Z"), pc: copy("2026-12-17T14:10:00Z") });
eq("the PC's is five days old", [late.length, late[0]?.key], [1, "backup-late:pc:2026-12-17:0"]);
check("and the line says since when", late[0]?.message.includes("since 17 Dec"), late[0]?.message);
eq("the same reminder for a week", copiesLate("2026-12-28", { server: null, pc: copy("2026-12-17T14:10:00Z") })[0].key, "backup-late:pc:2026-12-17:0");
eq("then again", copiesLate("2026-12-29", { server: null, pc: copy("2026-12-17T14:10:00Z") })[0].key, "backup-late:pc:2026-12-17:1");
eq("the server's is missed after two", copiesLate("2026-12-19", { server: fresh, pc: null }).map((x) => x.key), ["backup-late:server:2026-12-17:0"]);
eq("not after one", copiesLate("2026-12-18", { server: fresh, pc: null }), []);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
