// Trades sent to the Telegram bot: what a message, a PDF or a tapped button
// does. Nothing is written before Add is tapped, and Undo takes back exactly
// what Add wrote. The ledger, the drafts and Telegram are passed in, so
// scripts/test-telegram-bot.ts runs all of it with stand-ins;
// lib/telegram/live.ts has the real ones.

import { computePSXFees } from "@/lib/calculations/fees";
import { parseTyped, tradeDay } from "./trade-text";
import { addedText, askText, closedText, doubts, effectOf, esc, HELP, rs, splitPaper, type DraftRow, type Effect, type Placed } from "./plan";
import type { Paper } from "./paper";

export type Button = { text: string; data: string };
export type DraftStatus = "open" | "adding" | "added" | "undoing" | "undone" | "cancelled";
export type Draft = { id: string; chatId: string; messageId: number | null; source: "typed" | "paper"; rows: DraftRow[]; status: DraftStatus; txIds: string[]; cashIds: string[]; reason: string; at: number };
export type Written = { txIds: string[]; cashIds: string[] };

type Ledger = Parameters<typeof effectOf>;
export type Deps = {
  now: () => number;
  chatId: string; // the chat the app writes to
  isOwner: (userId: number) => Promise<boolean>;
  send: (chatId: string, text: string, buttons?: Button[]) => Promise<number | null>;
  edit: (chatId: string, messageId: number, text: string, buttons?: Button[]) => Promise<void>;
  answer: (callbackId: string, text?: string) => Promise<void>;
  file: (fileId: string) => Promise<Uint8Array | null>;
  paper: (bytes: Uint8Array) => Promise<Paper>;
  book: () => Promise<{ txs: Ledger[1]; cash: Ledger[2]; cgtPct: number; brokeragePct: number }>;
  market: () => Promise<{ known: (symbol: string) => boolean; close: (symbol: string) => { date: string; close: number } | null; holidays: Set<string> }>;
  write: (placed: Placed) => Promise<Written>;
  takeBack: (w: Written) => Promise<{ ok: boolean; why?: string }>;
  setReason: (txIds: string[], reason: string) => Promise<void>;
  drafts: {
    create: (d: Omit<Draft, "id" | "messageId" | "status" | "txIds" | "cashIds" | "at"> & { updateId: number; at: number }) => Promise<string | null>; // null: this update was answered before
    get: (id: string) => Promise<Draft | null>;
    claim: (id: string, from: DraftStatus, to: DraftStatus) => Promise<Draft | null>; // one tap wins
    save: (id: string, patch: Partial<Omit<Draft, "id" | "at">> & { addedAt?: number }) => Promise<void>;
    drop: (id: string) => Promise<void>;
    byMessage: (chatId: string, messageId: number) => Promise<Draft | null>;
    lastAdded: (chatId: string, since: number) => Promise<Draft | null>;
  };
};

const MAX_PDF = 10 * 1024 * 1024;
const REASON_WINDOW = 30 * 60_000;
const EXAMPLE = "MEBL 50 543.92";

const pkDay = (ms: number) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10);
export const sameChat = (chat: { id: number | string; username?: string }, saved: string) => String(chat.id) === saved.trim() || (saved.trim().startsWith("@") && (chat.username ?? "").toLowerCase() === saved.trim().slice(1).toLowerCase());

// One share bought, or one sold: something a single reason can be given for.
const oneShare = (rows: DraftRow[]) => {
  const trades = rows.filter((r) => r.kind === "trade");
  return trades.length > 0 && new Set(trades.map((t) => (t.kind === "trade" ? `${t.symbol}|${t.side}` : ""))).size === 1;
};
const symbolsOf = (rows: DraftRow[]) => [...new Set(rows.flatMap((r) => (r.kind === "trade" ? [r.symbol] : [])))].join(", ");

const buttonsFor = (id: string): Button[] => [{ text: "✅ Add", data: `a:${id}` }, { text: "Cancel", data: `c:${id}` }];

export async function handleUpdate(u: any, d: Deps): Promise<void> {
  if (u?.callback_query) return onTap(u.callback_query, d);
  const m = u?.message ?? u?.channel_post;
  if (!m?.chat) return;
  // Only its admins can post in a channel. Anywhere else the sender has to
  // be the owner: whose chat the saved one is, or who runs it.
  const saved = sameChat(m.chat, d.chatId);
  const allowed = m.chat.type === "channel" ? saved : (saved || m.chat.type === "private") && !!m.from && !m.from.is_bot && (await d.isOwner(m.from.id));
  if (!allowed) return;
  const chat = String(m.chat.id);
  const say = (text: string) => d.send(chat, text).then(() => undefined);

  if (m.document) return onFile(m, chat, Number(u.update_id), d);
  if (m.photo) return say(`I cannot read pictures. Send the broker's PDF, or type the trade: ${EXAMPLE}`);
  const text = String(m.text ?? "").trim();
  if (!text) return;
  if (/^\/?(?:start|help)(?:@\w+)?$/i.test(text) || /^\/start\b/i.test(text)) return say(HELP);

  const replied = m.reply_to_message ? await d.drafts.byMessage(chat, Number(m.reply_to_message.message_id)) : null;
  if (replied?.status === "added" && replied.txIds.length) return saveReason(replied, text, d);

  const mk = await d.market();
  const typed = parseTyped(text, { today: pkDay(d.now()), known: mk.known, close: (s) => mk.close(s)?.close ?? null });
  if (typed.rows.length) return onTyped(typed, chat, Number(u.update_id), mk, d);
  if (typed.problems.length) return say([...typed.problems.slice(0, 8).map(esc), "", `For example: ${EXAMPLE}`].join("\n"));

  // Words on their own, soon after a trade was added: the reason for it.
  const last = await d.drafts.lastAdded(chat, d.now() - REASON_WINDOW);
  if (last && !last.reason && oneShare(last.rows) && last.txIds.length) {
    if (/^(?:no|none|nothing|skip|later|-|ok(?:ay)?|thanks?|thank you)\W*$/i.test(text)) return d.drafts.save(last.id, { reason: "-" });
    if (/[A-Za-z]{3}/.test(text)) return saveReason(last, text, d);
  }
  if (m.chat.type === "private") return say(`I did not see a trade in that. For example: ${EXAMPLE}\n/help has the rest.`);
}

async function onTyped(typed: ReturnType<typeof parseTyped>, chat: string, updateId: number, mk: Awaited<ReturnType<Deps["market"]>>, d: Deps): Promise<void> {
  const book = await d.book();
  const day = tradeDay(new Date(d.now()), mk.holidays);
  const anyTrade = typed.rows.some((r) => r.kind === "trade");
  const rows: DraftRow[] = typed.rows.map((r) =>
    r.kind === "cash"
      ? { kind: "cash", type: r.type, date: r.date ?? (anyTrade ? day : pkDay(d.now())), amount: r.amount, notes: "" }
      : { kind: "trade", side: r.side, symbol: r.symbol, date: r.date ?? day, shares: r.shares, price: r.price, fees: r.fees ?? computePSXFees({ shares: r.shares, price: r.price, type: r.side, ratePct: book.brokeragePct }).fee, notes: r.reason }
  );
  const reason = oneShare(rows) ? [...new Set(typed.rows.flatMap((r) => (r.kind === "trade" && r.reason ? [r.reason] : [])))].join("; ") : "";
  const tradingDay = (x: string) => ![0, 6].includes(new Date(x + "T00:00:00Z").getUTCDay()) && !mk.holidays.has(x);
  await ask({ chat, updateId, source: "typed", rows, reason }, { problems: typed.problems, doubts: doubts(rows, book.txs, { close: mk.close, tradingDay }) }, book, d);
}

const FUTURE = /-(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)B?$/;

async function onFile(m: any, chat: string, updateId: number, d: Deps): Promise<void> {
  const doc = m.document;
  const say = (text: string) => d.send(chat, text).then(() => undefined);
  if (!/pdf/i.test(String(doc.mime_type ?? "")) && !/\.pdf$/i.test(String(doc.file_name ?? ""))) return say(`I can only read PDFs. Send the broker's PDF, or type the trade: ${EXAMPLE}`);
  if (Number(doc.file_size ?? 0) > MAX_PDF) return say("That PDF is over 10 MB, too big for a broker's paper.");
  const bytes = await d.file(String(doc.file_id));
  if (!bytes) return say("Telegram did not hand the file over. Send it again.");
  const paper = await d.paper(bytes).catch(() => null);
  if (!paper) return say("I could not open that PDF. Is it locked with a password?");
  if (paper.problems.length) return say([`<b>I took nothing from this ${paper.kind === "cashbook" ? "cashbook" : "note"}:</b> it does not add up.`, ...[...new Set(paper.problems)].slice(0, 6).map((p) => `• ${esc(p)}`)].join("\n"));
  if (!paper.rows.length) return say([paper.kind === "unknown" ? "I found no trades in this PDF. I can read the broker's cashbook, purchase and sale confirmations and contract notes." : "There are no trades or payments in it.", ...paper.left.map((l) => `Left out: ${esc(l)}`)].join("\n"));

  // The tape's marks for a share gone ex ("XYZXD") are not part of its symbol.
  const mk = await d.market();
  const left = [...paper.left];
  const rows: DraftRow[] = [];
  for (const r of paper.rows) {
    if (r.kind === "cash") {
      rows.push(r);
      continue;
    }
    const ex = /^(.+?)-?(?:XD|XB|XR)$/.exec(r.symbol);
    const symbol = !mk.known(r.symbol) && ex && mk.known(ex[1]) ? ex[1] : r.symbol;
    if (FUTURE.test(symbol) && !mk.known(symbol)) left.push(`${symbol} is a futures contract, not shares`);
    else rows.push({ ...r, symbol });
  }
  const book = await d.book();
  const s = splitPaper(rows, book.txs, book.cash);
  left.push(...s.unclear);
  if (!s.add.length) return say([s.unclear.length ? "Nothing added from this one." : s.there.length ? "All of it is already on your ledger." : "There is nothing to add in it.", ...left.map((l) => `Left out: ${esc(l)}`)].join("\n"));
  await ask({ chat, updateId, source: "paper", rows: s.add, reason: "" }, { there: s.there, left, doubts: paper.caution ? [paper.caution] : [], brokerCash: paper.closing, brokerDay: paper.closingDay }, book, d);
}

type Book = Awaited<ReturnType<Deps["book"]>>;

async function ask(
  q: { chat: string; updateId: number; source: "typed" | "paper"; rows: DraftRow[]; reason: string },
  o: { there?: DraftRow[]; left?: string[]; problems?: string[]; doubts?: string[]; brokerCash?: number | null; brokerDay?: string },
  book: Book,
  d: Deps
): Promise<void> {
  const at = d.now();
  const e = effectOf(q.rows, book.txs, book.cash, at, book.cgtPct);
  if (e.blocked.length) {
    await d.send(q.chat, [`<b>I cannot add this.</b>`, ...e.blocked.map(esc)].join("\n"));
    return;
  }
  const id = await d.drafts.create({ chatId: q.chat, updateId: q.updateId, source: q.source, rows: q.rows, reason: q.reason, at });
  if (!id) return; // Telegram sent the same message twice
  const messageId = await d.send(q.chat, askText(q.rows, e, o), buttonsFor(id));
  if (messageId == null) await d.drafts.drop(id);
  else await d.drafts.save(id, { messageId });
}

// Why a button did nothing.
function already(dr: Draft | null): string {
  if (!dr) return "This one is too old. Send it again.";
  return { open: "Tap Add to add it.", adding: "Adding it now.", added: "It is already added.", undoing: "Taking it back now.", undone: "It was taken back. Send it again to add it.", cancelled: "It was cancelled. Send it again to add it." }[dr.status];
}

async function onTap(q: any, d: Deps): Promise<void> {
  const [what, id] = String(q.data ?? "").split(":");
  const chat = q.message?.chat;
  if (!chat || !id || !q.from) return d.answer(String(q.id));
  if (!(sameChat(chat, d.chatId) || chat.type === "private") || !(await d.isOwner(q.from.id))) return d.answer(String(q.id), "Only the owner of this ledger can do that.");
  const answer = (text?: string) => d.answer(String(q.id), text?.slice(0, 190));
  const dr = await d.drafts.get(id);
  if (!dr || dr.chatId !== String(chat.id)) return answer(already(null));
  const messageId = Number(q.message.message_id);
  if (what === "a") return add(dr, messageId, answer, d);
  if (what === "u") return undo(dr, messageId, answer, d);
  if (what === "c") {
    const mine = await d.drafts.claim(id, "open", "cancelled");
    if (!mine) return answer(already(await d.drafts.get(id)));
    await d.edit(dr.chatId, messageId, closedText("Not added", dr.rows));
    return answer("Cancelled");
  }
  if (what === "r" && dr.txIds.length) {
    await d.setReason(dr.txIds, "");
    await d.drafts.save(id, { reason: "-" });
    await d.edit(dr.chatId, messageId, `Reason removed from ${esc(symbolsOf(dr.rows))}.`);
    return answer("Removed");
  }
  return answer();
}

async function add(dr: Draft, messageId: number, answer: (t?: string) => Promise<void>, d: Deps): Promise<void> {
  const mine = await d.drafts.claim(dr.id, "open", "adding");
  if (!mine) return answer(already(await d.drafts.get(dr.id)));
  let w: Written, rows = mine.rows, e: Effect;
  try {
    // The ledger may have moved since it asked: the same paper added twice,
    // or the shares sold meanwhile.
    const book = await d.book();
    if (mine.source === "paper") rows = splitPaper(rows, book.txs, book.cash).add;
    if (!rows.length) {
      await d.drafts.save(dr.id, { status: "cancelled" });
      await d.edit(dr.chatId, messageId, closedText("Already on your ledger", mine.rows));
      return answer("It is all on the ledger already.");
    }
    e = effectOf(rows, book.txs, book.cash, mine.at, book.cgtPct);
    if (e.blocked.length) {
      await d.drafts.save(dr.id, { status: "open" });
      return answer(e.blocked[0]);
    }
    w = await d.write(e.placed);
  } catch (err) {
    await d.drafts.save(dr.id, { status: "open" });
    await answer("That did not work and nothing was added. Tap Add again.");
    throw err;
  }
  // It is written: from here on nothing may open the draft again.
  await d.drafts.save(dr.id, { status: "added", rows, txIds: w.txIds, cashIds: w.cashIds, addedAt: d.now() });
  await d.edit(dr.chatId, messageId, addedText(rows, e, oneShare(rows) && !mine.reason), [{ text: "Undo", data: `u:${dr.id}` }]);
  return answer("Added");
}

async function undo(dr: Draft, messageId: number, answer: (t?: string) => Promise<void>, d: Deps): Promise<void> {
  const mine = await d.drafts.claim(dr.id, "added", "undoing");
  if (!mine) return answer(already(await d.drafts.get(dr.id)));
  const r = await d.takeBack({ txIds: mine.txIds, cashIds: mine.cashIds }).catch(() => ({ ok: false, why: "That did not work. Try again." }));
  if (!r.ok) {
    await d.drafts.save(dr.id, { status: "added" });
    return answer(r.why);
  }
  await d.drafts.save(dr.id, { status: "undone" });
  const book = await d.book();
  const e = effectOf([], book.txs, book.cash, d.now(), book.cgtPct);
  await d.edit(dr.chatId, messageId, closedText("↩️ Taken back", mine.rows, [`Cash: ${rs(e.after.balance)}`]));
  return answer("Taken back");
}

async function saveReason(dr: Draft, text: string, d: Deps): Promise<void> {
  const reason = text.replace(/\s+/g, " ").trim().slice(0, 300);
  await d.setReason(dr.txIds, reason);
  await d.drafts.save(dr.id, { reason });
  await d.send(dr.chatId, `📝 Saved as your reason for <b>${esc(symbolsOf(dr.rows))}</b>: “${esc(reason)}”`, [{ text: "Remove", data: `r:${dr.id}` }]);
}
