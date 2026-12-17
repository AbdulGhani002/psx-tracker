import "server-only";
import { connectDb } from "@/lib/db";
import { uid } from "@/lib/auth/uid";
import { CashEntryModel, HoldingModel, TransactionModel } from "@/lib/models";
import { deriveFromTransactions, oversold } from "@/lib/calculations/holding";
import { getCompanyInfo } from "@/lib/prices";
import { selectedPortfolio, defaultPortfolio } from "@/lib/portfolios";
import { withReason } from "@/lib/notes/reminders";
import { cashOf, txOf, type Placed } from "@/lib/telegram/plan";

// Writing trades and payments for the current user outside the forms: the
// broker statement route and the Telegram bot. A trade is written as the Add
// trade form writes it (a holding made for a new share, the row, the holding
// worked out again). All of the rows go in or none do.

export async function recomputeHolding(symbol: string): Promise<{ shares: number; avgCost: number }> {
  const userId = await uid();
  const d = deriveFromTransactions((await TransactionModel.find({ userId, symbol, deletedAt: null }).sort({ date: 1, createdAt: 1 }).lean()) as any);
  await HoldingModel.findOneAndUpdate({ userId, symbol }, { currentShares: d.shares, avgCostBasis: d.avgCost, totalCost: d.totalCost, realizedPL: d.realizedPL, totalDividendsReceived: d.dividendsReceived });
  return { shares: d.shares, avgCost: d.avgCost };
}

export async function holdingFor(symbol: string) {
  const userId = await uid();
  const there = await HoldingModel.findOne({ userId, symbol });
  if (there) return there;
  const info = await getCompanyInfo(symbol).catch(() => null);
  return HoldingModel.create({ userId, symbol, name: info?.name ?? symbol, sector: info?.sector ?? "Unknown", shariaCompliant: false });
}

export type Written = { txIds: string[]; cashIds: string[] };

// `at` is when each row counts as entered (lib/telegram/plan placeRows): a
// day's cash is worked out in that order. Mongoose keeps a createdAt given
// to a new row.
export async function writeRows(placed: Placed): Promise<Written> {
  await connectDb();
  const userId = await uid();
  const portfolioId = (await selectedPortfolio())?._id ?? (await defaultPortfolio())?._id ?? "";
  const out: Written = { txIds: [], cashIds: [] };
  const symbols = [...new Set(placed.flatMap((p) => (p.row.kind === "trade" ? [p.row.symbol] : [])))];
  for (const s of symbols) await holdingFor(s);
  try {
    for (const { row, at } of placed) {
      if (row.kind === "trade") out.txIds.push(String((await new TransactionModel({ userId, portfolioId, ...txOf(row, at) }).save())._id));
      else out.cashIds.push(String((await new CashEntryModel({ userId, portfolioId, ...cashOf(row, at) }).save())._id));
    }
  } catch (e) {
    await TransactionModel.deleteMany({ _id: { $in: out.txIds }, userId }).catch(() => {});
    await CashEntryModel.deleteMany({ _id: { $in: out.cashIds }, userId }).catch(() => {});
    for (const s of symbols) await recomputeHolding(s).catch(() => {});
    throw e;
  }
  for (const s of symbols) await recomputeHolding(s);
  return out;
}

// Takes back exactly those rows: the trades to the Trash, the payments gone.
// Refused when shares bought in them have been sold since.
export async function takeBack(w: Written): Promise<{ ok: boolean; why?: string }> {
  await connectDb();
  const userId = await uid();
  const mine = (await TransactionModel.find({ _id: { $in: w.txIds }, userId, deletedAt: null }, { symbol: 1 }).lean()) as any[];
  const symbols = [...new Set(mine.map((t) => String(t.symbol)))];
  for (const s of symbols) {
    const all = (await TransactionModel.find({ userId, symbol: s, deletedAt: null }).lean()) as any[];
    const left = all.filter((t) => !w.txIds.includes(String(t._id)));
    if (oversold(left) && !oversold(all)) return { ok: false, why: `You have sold some of this ${s} since. Take that sale back first.` };
  }
  await TransactionModel.updateMany({ _id: { $in: w.txIds }, userId, deletedAt: null }, { $set: { deletedAt: new Date() } });
  await CashEntryModel.deleteMany({ _id: { $in: w.cashIds }, userId });
  for (const s of symbols) await recomputeHolding(s);
  return { ok: true };
}

// The reason for those trades, kept in their notes (none: taken out).
export async function setReason(txIds: string[], reason: string): Promise<void> {
  await connectDb();
  const userId = await uid();
  for (const t of (await TransactionModel.find({ _id: { $in: txIds }, userId }, { notes: 1 }).lean()) as any[]) await TransactionModel.updateOne({ _id: t._id, userId }, { $set: { notes: withReason(t.notes, reason) } });
}
