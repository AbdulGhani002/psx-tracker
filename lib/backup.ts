import "server-only";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { connectDb } from "@/lib/db";
import { APP_VERSION } from "@/lib/version";
import {
  AlertLogModel,
  AppSettingsModel,
  BuyListModel,
  CashEntryModel,
  CommodityTradeModel,
  DecisionLogModel,
  DecisionModel,
  FeedSnapshotModel,
  FixedIncomeModel,
  HoldingModel,
  MutualFundModel,
  PlaybookModel,
  PmexAccountModel,
  PortfolioModel,
  PriceRulesModel,
  RateSnapshotModel,
  SavingsAccountModel,
  SbpRateModel,
  ScenarioProjectionModel,
  TargetAllocationModel,
  TransactionModel,
} from "@/lib/models";
import { claimed, copiesLate, faults, sameShape, standIns, type Copies, type Copy, type Row, type Rule } from "@/lib/calculations/backup";

// The backup file: every row that belongs to the signed-in user, deleted
// trades included. What belongs to nobody (prices, company figures, rates,
// announcements) is read again from its source and is not in it.

// Portfolios first: the rows after them point at them.
const COLLECTIONS: Array<Rule & { model: any }> = [
  { name: "Portfolio", model: PortfolioModel, unique: "name" },
  { name: "AppSettings", model: AppSettingsModel, one: true },
  { name: "PriceRules", model: PriceRulesModel, one: true },
  { name: "Playbook", model: PlaybookModel, one: true },
  { name: "TargetAllocation", model: TargetAllocationModel, unique: "symbol" },
  { name: "BuyList", model: BuyListModel, unique: "symbol" },
  { name: "Holding", model: HoldingModel, unique: "symbol" },
  { name: "Transaction", model: TransactionModel, unique: "warrantNo" },
  { name: "CashEntry", model: CashEntryModel },
  { name: "DecisionLog", model: DecisionLogModel },
  { name: "Decision", model: DecisionModel },
  { name: "MutualFund", model: MutualFundModel },
  { name: "SavingsAccount", model: SavingsAccountModel },
  { name: "FixedIncome", model: FixedIncomeModel },
  { name: "RateSnapshot", model: RateSnapshotModel, unique: "month" },
  { name: "SbpRate", model: SbpRateModel, unique: "effectiveDate" },
  { name: "CommodityTrade", model: CommodityTradeModel },
  { name: "PmexAccount", model: PmexAccountModel, unique: "accountNo" },
  { name: "ScenarioProjection", model: ScenarioProjectionModel },
  // What Telegram has been told, or a restore would send it all again.
  { name: "AlertLog", model: AlertLogModel, unique: "dedupeKey" },
];

// Kept one per user in the feed store: your principles, the rates you typed
// on the Fair P/E page, the swing book, and the last known Shariah list.
// Everything else kept there per user is worked out again.
const NOTES = ["principles", "fairpe:inputs", "swing:state", "kmiMembers"];

export async function exportBackup(userId: string) {
  await connectDb();
  const collections: Record<string, unknown[]> = {};
  for (const c of COLLECTIONS) collections[c.name] = await c.model.find({ userId }).lean();
  const kept = (await FeedSnapshotModel.find({ key: { $in: NOTES.map((n) => `${n}:${userId}`) } }).lean()) as any[];
  collections.Notes = NOTES.flatMap((name) => {
    const d = kept.find((x) => x.key === `${name}:${userId}`);
    return d ? [{ name, data: d.data, status: d.status, note: d.note, updatedAt: d.updatedAt }] : [];
  });
  return {
    app: "psx-tracker-v2",
    schemaVersion: 2,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    totalDocs: Object.values(collections).reduce((s, rows) => s + rows.length, 0),
    collections,
  };
}

export type Outcome = { restored: number; cleared?: number; failed?: number; error?: string; rolledBack?: boolean };

export const faultsIn = (file: Record<string, Row[]>): string[] => COLLECTIONS.flatMap((c) => (Array.isArray(file[c.name]) ? faults(c, file[c.name]) : []));

// A row of the file as it goes to the database: checked against its schema,
// and written by the driver, so that nothing is added or dated on the way.
function fitted(model: any, row: Row): Row {
  const doc = new model(row);
  const wrong = doc.validateSync();
  if (wrong) throw wrong;
  return sameShape(doc.toObject({ minimize: false }), row) as Row;
}

// Loads a file into the user's account, whoever's id its rows carry. A
// collection the file does not have is left alone. createdAt and updatedAt
// stay as they were.
//   replace  clears each collection first; one that will not load is put
//            back as it was
//   merge    row by row: a row of the file takes the place of the one here
//            with its id or its name, and nothing else is touched
export async function restoreBackup(userId: string, file: Record<string, Row[]>, mode: "replace" | "merge"): Promise<{ ok: boolean; report: Record<string, Outcome> }> {
  await connectDb();
  const report: Record<string, Outcome> = {};
  let moved = new Map<string, string>(); // a portfolio of the file -> the one here of the same name

  for (const c of COLLECTIONS) {
    const rows = file[c.name];
    if (!Array.isArray(rows)) continue;

    if (mode === "replace") {
      let docs: Row[];
      try {
        docs = rows.map((r) => fitted(c.model, claimed(r, userId, moved)));
      } catch (e) {
        report[c.name] = { restored: 0, error: String(e), rolledBack: true };
        continue;
      }
      const before = await c.model.collection.find({ userId }).toArray();
      try {
        const gone = await c.model.deleteMany({ userId });
        if (docs.length) await c.model.collection.insertMany(docs);
        report[c.name] = { cleared: gone.deletedCount ?? 0, restored: docs.length };
      } catch (e) {
        let rolledBack = false;
        try {
          await c.model.deleteMany({ userId });
          if (before.length) await c.model.collection.insertMany(before);
          rolledBack = true;
        } catch {
          /* the report says it is not back */
        }
        report[c.name] = { restored: 0, error: String(e), rolledBack };
      }
      continue;
    }

    const here: Row[] = c.one || c.unique ? await c.model.find({ userId }).lean() : [];
    const same = standIns(c, here, rows);
    if (c.name === "Portfolio") moved = same;
    const r: Outcome = { restored: 0 };
    for (const row of rows) {
      try {
        // Already told: the line here stands.
        if (c.name === "AlertLog" && same.has(String(row._id))) continue;
        // The one here keeps its id, which other rows may point at.
        const twin = same.get(String(row._id));
        const doc = fitted(c.model, claimed(twin ? { ...row, _id: twin } : row, userId, moved));
        if (doc._id == null) await c.model.collection.insertOne(doc);
        else await c.model.collection.replaceOne({ _id: doc._id, userId }, doc, { upsert: true });
        r.restored++;
      } catch (e) {
        r.failed = (r.failed ?? 0) + 1;
        r.error ??= String(e);
      }
    }
    if (c.name === "Portfolio") {
      // One default: the one it was here, when it still is.
      const defaults = ((await c.model.find({ userId, isDefault: true }, { _id: 1 }).lean()) as any[]).map((d) => String(d._id));
      const was = String(here.find((p) => p.isDefault)?._id ?? "");
      if (defaults.length > 1) await c.model.updateMany({ userId, _id: { $ne: defaults.includes(was) ? was : defaults[0] } }, { $set: { isDefault: false } }, { timestamps: false });
    }
    report[c.name] = r;
  }

  if (Array.isArray(file.Notes)) {
    const r: Outcome = { restored: 0 };
    const rows = file.Notes.filter((n) => NOTES.includes(String(n.name)) && n.data != null);
    try {
      if (mode === "replace") r.cleared = (await FeedSnapshotModel.deleteMany({ key: { $in: NOTES.filter((n) => !rows.some((x) => x.name === n)).map((n) => `${n}:${userId}`) } })).deletedCount ?? 0;
      for (const n of rows) {
        const key = `${n.name}:${userId}`;
        await FeedSnapshotModel.updateOne({ key }, { $set: { key, data: n.data, status: String(n.status ?? "ok"), note: String(n.note ?? ""), updatedAt: new Date(String(n.updatedAt ?? Date.now())) } }, { upsert: true, timestamps: false });
        r.restored++;
      }
    } catch (e) {
      r.error = String(e);
    }
    report.Notes = r;
  }
  return { ok: Object.values(report).every((r) => !r.error), report };
}

// --- the copies: the server makes one of the whole database every night, and
// the home machine takes the newest one over (scripts/pull-backup.sh) and
// says so here.

const PC_COPY = "backup:pc";
const NIGHTLY = process.env.BACKUP_DIR || "/root/backups/psx-tracker-v2";

async function newestNightly(): Promise<Copy | null> {
  try {
    const file = (await readdir(NIGHTLY)).filter((f) => f.endsWith(".archive.gz")).sort().pop();
    if (!file) return null;
    const s = await stat(path.join(NIGHTLY, file));
    return { file, bytes: s.size, at: s.mtime.toISOString() };
  } catch {
    return null; // no such folder on this machine
  }
}

export async function backupCopies(): Promise<Copies> {
  await connectDb();
  const [server, d] = await Promise.all([newestNightly(), FeedSnapshotModel.findOne({ key: PC_COPY }).lean() as Promise<any>]);
  return { server, pc: d?.data?.file ? d.data : null };
}

export async function keepPcCopy(copy: Copy): Promise<void> {
  await connectDb();
  await FeedSnapshotModel.updateOne({ key: PC_COPY }, { $set: { key: PC_COPY, data: copy, status: "ok", note: copy.file, updatedAt: new Date() } }, { upsert: true });
}

// For the alerts job: a word when the copies have stopped coming.
export async function backupAlerts(now = Date.now()): Promise<Array<{ key: string; message: string }>> {
  const pk = new Date(now + 5 * 3600_000);
  return pk.getUTCHours() < 9 ? [] : copiesLate(pk.toISOString().slice(0, 10), await backupCopies());
}
