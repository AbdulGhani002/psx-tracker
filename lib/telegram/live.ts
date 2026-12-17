import "server-only";
import { connectDb } from "@/lib/db";
import { uid } from "@/lib/auth/uid";
import { getAppSettings } from "@/lib/data";
import { BotDraftModel, CashEntryModel, HoldingModel, TransactionModel } from "@/lib/models";
import { setReason, takeBack, writeRows } from "@/lib/ledger/write";
import { listings } from "@/lib/listings";
import { marketHolidays } from "@/lib/market-calendar";
import { latestCloses } from "@/lib/quant/sheet-bars";
import { editTelegram, sendTelegramAsk, telegramCall, telegramFile } from "@/lib/notify/telegram";
import { readPaper } from "./paper";
import type { Deps, Draft } from "./bot";

// The bot's real ledger, drafts and Telegram, for the current user
// (lib/telegram/bot.ts has what it does with them).

const HOUR = 3600_000;
const OPEN_FOR = 24 * HOUR; // a question not answered by then is asked again
const UNDO_FOR = 14 * 24 * HOUR;

const asDraft = (x: any): Draft => ({
  id: String(x._id),
  chatId: x.chatId,
  messageId: x.messageId ?? null,
  source: x.source,
  rows: x.rows ?? [],
  status: x.status,
  txIds: x.txIds ?? [],
  cashIds: x.cashIds ?? [],
  reason: x.reason ?? "",
  at: new Date(x.createdAt).getTime(),
});

// Who runs the chat the app writes to: the person a private chat is with, or
// an admin of the channel or group. Kept ten minutes.
const owners = new Map<string, { yes: boolean; until: number }>();
export async function isChatOwner(token: string, chatId: string, userId: number): Promise<boolean> {
  if (/^\d+$/.test(chatId)) return String(userId) === chatId;
  const key = `${chatId}:${userId}`;
  const seen = owners.get(key);
  if (seen && seen.until > Date.now()) return seen.yes;
  const r = await telegramCall(token, "getChatMember", { chat_id: chatId, user_id: userId });
  const yes = r.ok && ["creator", "administrator"].includes(r.result?.status);
  if (owners.size > 500) owners.clear();
  if (r.ok || (r.status ?? 0) < 500) owners.set(key, { yes, until: Date.now() + 600_000 });
  return yes;
}

export function liveDeps(token: string, chatId: string): Deps {
  const mine = async () => {
    await connectDb();
    return uid();
  };
  return {
    now: () => Date.now(),
    chatId,
    isOwner: (userId) => isChatOwner(token, chatId, userId),
    send: async (chat, text, buttons) => {
      const r = await sendTelegramAsk(token, chat, text, buttons ?? null);
      if (!r.ok) console.error("[telegram] message not sent:", r.detail);
      return r.messageId;
    },
    edit: async (chat, messageId, text, buttons) => {
      const r = await editTelegram(token, chat, messageId, text, buttons);
      if (!r.ok) console.error("[telegram] message not edited:", r.detail);
    },
    answer: async (id, text) => void (await telegramCall(token, "answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) })),
    file: (id) => telegramFile(token, id),
    paper: readPaper,
    book: async () => {
      const userId = await mine();
      const [txs, cash, s] = await Promise.all([TransactionModel.find({ userId, deletedAt: null }).sort({ date: 1, createdAt: 1 }).lean(), CashEntryModel.find({ userId }).lean(), getAppSettings()]);
      return { txs: txs as any, cash: cash as any, cgtPct: Number(s.filerStatus === "filer" ? s.cgtRateFiler : s.cgtRateNonFiler), brokeragePct: Number(s.brokeragePct) };
    },
    market: async () => {
      const userId = await mine();
      const [closes, holidays, held] = await Promise.all([
        latestCloses().catch(() => new Map<string, { date: string; close: number }>()),
        marketHolidays().catch(() => new Set<string>()),
        HoldingModel.find({ userId }, { symbol: 1 }).lean() as Promise<any[]>,
      ]);
      const known = new Set([...listings().map((l) => l.symbol), ...held.map((h) => String(h.symbol))]);
      return { known: (s) => known.has(s), close: (s) => closes.get(s) ?? null, holidays };
    },
    write: writeRows,
    takeBack,
    setReason,
    drafts: {
      create: async (d) => {
        const userId = await mine();
        try {
          const doc = await new BotDraftModel({ userId, chatId: d.chatId, updateId: d.updateId, source: d.source, rows: d.rows, reason: d.reason, createdAt: new Date(d.at), expiresAt: new Date(d.at + OPEN_FOR) }).save();
          return String(doc._id);
        } catch (e: any) {
          if (e?.code === 11000) return null;
          throw e;
        }
      },
      get: async (id) => {
        const x = /^[a-f0-9]{24}$/.test(id) ? await BotDraftModel.findOne({ _id: id, userId: await mine() }).lean() : null;
        return x ? asDraft(x) : null;
      },
      claim: async (id, from, to) => {
        const x = await BotDraftModel.findOneAndUpdate({ _id: id, userId: await mine(), status: from }, { $set: { status: to } }, { new: true }).lean();
        return x ? asDraft(x) : null;
      },
      save: async (id, patch) => {
        const { addedAt, ...rest } = patch;
        await BotDraftModel.updateOne({ _id: id, userId: await mine() }, { $set: { ...rest, ...(addedAt ? { addedAt: new Date(addedAt), expiresAt: new Date(addedAt + UNDO_FOR) } : {}) } });
      },
      drop: async (id) => void (await BotDraftModel.deleteOne({ _id: id, userId: await mine() })),
      byMessage: async (chatId, messageId) => {
        const x = await BotDraftModel.findOne({ userId: await mine(), chatId, messageId }).lean();
        return x ? asDraft(x) : null;
      },
      lastAdded: async (chatId, since) => {
        const x = await BotDraftModel.findOne({ userId: await mine(), chatId, status: "added", addedAt: { $gte: new Date(since) } }).sort({ addedAt: -1 }).lean();
        return x ? asDraft(x) : null;
      },
    },
  };
}
