// The bot from message to ledger and back (lib/telegram/bot), with a ledger
// in memory and a Telegram that only listens.
// Run: npx tsx scripts/test-telegram-bot.ts
import { handleUpdate, type Deps, type Draft } from "../lib/telegram/bot";
import { cashOf, txOf, type DraftCash, type DraftTrade } from "../lib/telegram/plan";
import type { Paper } from "../lib/telegram/paper";
import { deriveFromTransactions, oversold } from "../lib/calculations/holding";
import { withReason } from "../lib/notes/reminders";

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, extra: unknown = "") => {
  cond ? (pass++, console.log(`  ok   ${label}`)) : (fail++, console.log(`  FAIL ${label}  ${typeof extra === "string" ? extra : JSON.stringify(extra)}`));
};

const CHANNEL = "-100777", OWNER = 11, STRANGER = 22;
const CLOSES: Record<string, number> = { AAA: 110, BBB: 70 };

function world(o: { chatId?: string; paper?: Paper | null; failWrite?: boolean } = {}) {
  let id = 0, clock = Date.parse("2026-12-17T08:00:00Z"); // 1 pm in Karachi, a Thursday
  const txs: any[] = [], cash: any[] = [], drafts = new Map<string, Draft & { updateId: number; addedAt?: number }>();
  const said: Array<{ how: "send" | "edit" | "answer"; chat?: string; message?: number; text?: string; buttons?: Array<{ text: string; data: string }> }> = [];
  const st = { failWrite: !!o.failWrite };
  const deps: Deps = {
    now: () => (clock += 1000),
    chatId: o.chatId ?? CHANNEL,
    isOwner: async (u) => u === OWNER,
    send: async (chat, text, buttons) => (said.push({ how: "send", chat, text, buttons, message: ++id }), id),
    edit: async (chat, message, text, buttons) => void said.push({ how: "edit", chat, message, text, buttons }),
    answer: async (_c, text) => void said.push({ how: "answer", text }),
    file: async () => new Uint8Array([1]),
    paper: async () => {
      if (o.paper === null) throw new Error("locked");
      return o.paper!;
    },
    book: async () => ({ txs: txs.filter((t) => !t.deletedAt), cash: [...cash], cgtPct: 15, brokeragePct: 0.15 }),
    market: async () => ({ known: (s) => s in CLOSES, close: (s) => (CLOSES[s] ? { date: "2026-12-16", close: CLOSES[s] } : null), holidays: new Set() }),
    write: async (placed) => {
      if (st.failWrite) throw new Error("no database");
      const w = { txIds: [] as string[], cashIds: [] as string[] };
      for (const { row, at } of placed) {
        const _id = `r${++id}`;
        if (row.kind === "trade") txs.push({ _id, ...txOf(row as DraftTrade, at) }), w.txIds.push(_id);
        else cash.push({ _id, ...cashOf(row as DraftCash, at) }), w.cashIds.push(_id);
      }
      return w;
    },
    takeBack: async (w) => {
      const left = txs.filter((t) => !t.deletedAt && !w.txIds.includes(t._id));
      for (const s of new Set(txs.filter((t) => w.txIds.includes(t._id)).map((t) => t.symbol))) if (oversold(left.filter((t) => t.symbol === s))) return { ok: false, why: `You have sold some of this ${s} since` };
      txs.forEach((t) => w.txIds.includes(t._id) && (t.deletedAt = new Date()));
      for (const c of w.cashIds) cash.splice(cash.findIndex((x) => x._id === c), 1);
      return { ok: true };
    },
    setReason: async (ids, reason) => txs.forEach((t) => ids.includes(t._id) && (t.notes = withReason(t.notes, reason))),
    drafts: {
      create: async (d) => {
        if ([...drafts.values()].some((x) => x.updateId === d.updateId)) return null;
        const k = `d${++id}`;
        drafts.set(k, { id: k, messageId: null, status: "open", txIds: [], cashIds: [], ...d });
        return k;
      },
      get: async (k) => (drafts.has(k) ? { ...drafts.get(k)! } : null),
      claim: async (k, from, to) => {
        const x = drafts.get(k);
        if (!x || x.status !== from) return null;
        x.status = to;
        return { ...x };
      },
      save: async (k, patch) => void Object.assign(drafts.get(k)!, patch),
      drop: async (k) => void drafts.delete(k),
      byMessage: async (chat, m) => [...drafts.values()].find((x) => x.chatId === chat && x.messageId === m) ?? null,
      lastAdded: async (chat, since) => [...drafts.values()].filter((x) => x.chatId === chat && x.status === "added" && (x.addedAt ?? 0) >= since).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))[0] ?? null,
    },
  };
  let update = 100;
  const last = (how?: string) => [...said].reverse().find((s) => !how || s.how === how);
  return {
    txs, cash, drafts, said, st, last,
    later: (ms: number) => (clock += ms),
    live: () => txs.filter((t) => !t.deletedAt),
    post: (text: string, extra: object = {}) => handleUpdate({ update_id: ++update, channel_post: { message_id: ++id, chat: { id: Number(CHANNEL), type: "channel" }, text, ...extra } }, deps),
    again: (text: string) => handleUpdate({ update_id: update, channel_post: { message_id: id, chat: { id: Number(CHANNEL), type: "channel" }, text } }, deps),
    pm: (text: string, from = OWNER, chat = from) => handleUpdate({ update_id: ++update, message: { message_id: ++id, from: { id: from, is_bot: false }, chat: { id: chat, type: "private" }, text } }, deps),
    group: (text: string, from: number) => handleUpdate({ update_id: ++update, message: { message_id: ++id, from: { id: from, is_bot: false }, chat: { id: Number(CHANNEL), type: "supergroup" }, text } }, deps),
    pdf: (doc: object = {}) => handleUpdate({ update_id: ++update, channel_post: { message_id: ++id, chat: { id: Number(CHANNEL), type: "channel" }, document: { file_id: "f", file_name: "cashbook.pdf", mime_type: "application/pdf", file_size: 1000, ...doc } } }, deps),
    tap: (label: string, from = OWNER, on = [...said].reverse().find((s) => s.buttons?.some((b) => b.text.includes(label)))) =>
      handleUpdate({ update_id: ++update, callback_query: { id: "q", from: { id: from }, data: on!.buttons!.find((b) => b.text.includes(label))!.data, message: { message_id: on!.message, chat: { id: Number(on!.chat), type: on!.chat!.startsWith("-") ? "channel" : "private" } } } }, deps),
  };
}

async function main() {
  console.log("a typed trade");
  let w = world();
  await w.post("AAA 50 108.5");
  ok("it asks, with Add and Cancel", /Add this trade\?/.test(w.last()!.text!) && w.last()!.buttons!.map((b) => b.text).join() === "✅ Add,Cancel", w.last());
  ok("nothing is written yet", w.txs.length === 0);
  await w.tap("Add");
  ok("Add writes it", w.live().length === 1 && w.txs[0].shares === 50 && w.txs[0].pricePerShare === 108.5 && w.txs[0].type === "BUY");
  ok("today, with the broker's usual charge", w.txs[0].date.toISOString().slice(0, 10) === "2026-12-17" && w.txs[0].fees === 9.36, [w.txs[0].date, w.txs[0].fees]);
  ok("the message says so, with Undo", /Added/.test(w.last("edit")!.text!) && w.last("edit")!.buttons![0].text === "Undo" && w.last("edit")!.message === w.said[0].message);
  ok("and asks why", /Why this trade\?/.test(w.last("edit")!.text!));
  await w.tap("Add", OWNER, w.said[0]);
  ok("a second tap adds nothing", w.live().length === 1 && w.last("answer")!.text === "It is already added.", w.last("answer"));

  console.log("\nthe reason");
  await w.post("cheap after the results, want it for the dividend");
  ok("the next words are the reason", w.txs[0].notes === "cheap after the results, want it for the dividend", w.txs[0].notes);
  ok("and it says where it went", /Saved as your reason for <b>AAA<\/b>/.test(w.last("send")!.text!));
  await w.post("market looks heavy today");
  ok("more words after that are left alone", w.txs[0].notes.startsWith("cheap"));
  await w.tap("Remove");
  ok("it can be removed", w.txs[0].notes === "");
  await w.post("just thinking aloud here");
  ok("and stays removed", w.txs[0].notes === "");
  const added = w.said.find((s) => s.how === "send" && /Add this trade/.test(s.text!))!;
  await w.post("for the long run", { reply_to_message: { message_id: added.message } });
  ok("a reply to the trade sets it any time", w.txs[0].notes === "for the long run", w.txs[0].notes);

  console.log("\nundo");
  await w.tap("Undo");
  ok("takes it back", w.live().length === 0 && /Taken back/.test(w.last("edit")!.text!) && !w.last("edit")!.buttons?.length, w.last("edit"));
  await w.tap("Undo", OWNER, w.said.filter((s) => s.buttons?.some((b) => b.text === "Undo"))[0]);
  ok("once", /taken back/i.test(w.last("answer")!.text!));
  w = world();
  await w.post("AAA 50 108.5 cheap");
  await w.tap("Add");
  ok("a reason on the line is kept and not asked for again", w.txs[0].notes === "cheap" && !/Why this trade/.test(w.last("edit")!.text!), w.txs[0].notes);
  const firstAdded = w.last("edit")!;
  await w.post("sell AAA 20 111");
  await w.tap("Add");
  ok("a sale", w.live().length === 2 && w.txs[1].shares === -20 && deriveFromTransactions(w.live()).shares === 30);
  await w.tap("Undo", OWNER, firstAdded);
  ok("a buy whose shares were sold since stays", w.live().length === 2 && /You have sold some of this AAA since/.test(w.last("answer")!.text!), w.last("answer"));
  await w.tap("Undo");
  await w.tap("Undo", OWNER, firstAdded);
  ok("after the sale is taken back it goes too", w.live().length === 0);

  console.log("\ncancel, and what cannot be added");
  w = world();
  await w.post("AAA 50 108.5");
  await w.tap("Cancel");
  ok("cancelled", /Not added/.test(w.last("edit")!.text!) && w.txs.length === 0);
  await w.tap("Add", OWNER, w.said[0]);
  ok("and it stays cancelled", w.txs.length === 0 && /was cancelled/.test(w.last("answer")!.text!));
  await w.post("sell AAA 10 111");
  ok("shares not held", /I cannot add this/.test(w.last()!.text!) && /You hold 0 AAA, so 10 cannot be sold/.test(w.last()!.text!) && !w.last()!.buttons);
  await w.post("AAA 50");
  ok("half a trade gets an example", /For example: MEBL 50 543\.92/.test(w.last()!.text!), w.last());
  const before = w.said.length;
  await w.post("good morning, quiet market today");
  ok("a channel post that is not a trade gets no answer", w.said.length === before);
  await w.post("AAA 50 1085");
  ok("a price with a digit too many is pointed out", /⚠️ AAA closed at 110/.test(w.last()!.text!), w.last()!.text);
  w = world({ failWrite: true });
  await w.post("AAA 50 108.5");
  await w.tap("Add").catch(() => {});
  ok("a failed write says so", /nothing was added/.test(w.last("answer")!.text!) && w.txs.length === 0);
  w.st.failWrite = false;
  await w.tap("Add");
  ok("and Add can be tapped again", w.live().length === 1);

  console.log("\nthe same message twice");
  w = world();
  await w.post("AAA 50 108.5");
  const n = w.said.length;
  await w.again("AAA 50 108.5");
  ok("is asked about once", w.said.length === n && w.drafts.size === 1);

  console.log("\nseveral in one message");
  w = world();
  await w.post("deposit 200k\nAAA 1000 108\nBBB 500 70.2");
  ok("one question for all of it", /Add 2 trades and 1 payment\?/.test(w.last()!.text!), w.last()!.text);
  await w.tap("Add");
  ok("all of it written, the deposit first", w.live().length === 2 && w.cash.length === 1 && w.cash[0].createdAt < w.txs[0].createdAt);
  ok("the deposit paid for them: no automatic one", !/automatic deposit/.test(w.last("edit")!.text!), w.last("edit")!.text);
  ok("two shares: no one reason to ask for", !/Why this trade/.test(w.last("edit")!.text!));
  await w.tap("Undo");
  ok("undo takes back all three", w.live().length === 0 && w.cash.length === 0);

  console.log("\nthe broker's cashbook");
  const fill = (ref: string, symbol: string, side: "BUY" | "SELL", shares: number, price: number): DraftTrade => ({ kind: "trade", side, symbol, date: "2026-12-17", shares, price, fees: 5, notes: `BMA cashbook 17 Dec 2026, trade ${ref}: brokerage 4.35 + FED 0.65`, ref });
  const paper: Paper = { kind: "cashbook", rows: [{ kind: "cash", type: "DEPOSIT", date: "2026-12-17", amount: 20000, notes: "CDC raast payment (BMA voucher GBR0900001)", ref: "GBR0900001", first: true }, fill("90000001", "AAA", "BUY", 50, 108.5), fill("90000002", "BBBXD", "BUY", 20, 70)], left: [], problems: [], closing: 123.4, closingDay: "2026-12-17", caution: "" };
  w = world({ paper });
  await w.post("AAA 50 108.5 cheap");
  await w.tap("Add");
  await w.pdf();
  ok("what is already typed is not added again", /Add 1 trade and 1 payment\?/.test(w.last()!.text!) && /Already on the ledger: 1 trade/.test(w.last()!.text!), w.last()!.text);
  ok("a share marked ex is the same share", /Buy 20 BBB at 70/.test(w.last()!.text!));
  ok("the broker's own balance is shown", /The cashbook's own balance on Thu 17 Dec: Rs 123/.test(w.last()!.text!));
  const askedFirst = w.last()!;
  await w.pdf();
  await w.tap("Add");
  ok("added", w.live().length === 2 && w.cash.length === 1);
  await w.tap("Add", OWNER, askedFirst);
  ok("the same paper asked about twice is still added once", w.live().length === 2 && w.cash.length === 1 && /already/.test(w.last("answer")!.text!), w.last("answer"));
  await w.pdf();
  ok("sent again: nothing to add", /All of it is already on your ledger/.test(w.last()!.text!) && !w.last()!.buttons);
  w = world({ paper: { ...paper, rows: [], problems: ["90000001: 66 x 558.78 + 46.94 is not 31,343.46"] } });
  await w.pdf();
  ok("one that does not add up: nothing taken, and why", /I took nothing from this cashbook/.test(w.last()!.text!) && /66 x 558\.78/.test(w.last()!.text!));
  w = world({ paper: { ...paper, kind: "unknown", rows: [] } });
  await w.pdf();
  ok("another kind of PDF", /I found no trades in this PDF/.test(w.last()!.text!));
  w = world({ paper: null });
  await w.pdf();
  ok("a locked PDF", /locked with a password/.test(w.last()!.text!));
  await w.pdf({ file_name: "trades.xlsx", mime_type: "application/vnd.ms-excel" });
  ok("not a PDF", /only read PDFs/.test(w.last()!.text!));
  await w.pdf({ file_size: 30e6 });
  ok("too big", /over 10 MB/.test(w.last()!.text!));
  w = world({ paper: { ...paper, rows: [fill("90000003", "AAA-DECB", "BUY", 500, 110)] } });
  await w.pdf();
  ok("a futures contract is not shares", /AAA-DECB is a futures contract/.test(w.last()!.text!) && !w.last()!.buttons, w.last());

  console.log("\nwho may");
  w = world();
  await w.post("AAA 50 108.5");
  await w.tap("Add", STRANGER);
  ok("a stranger's tap does nothing", w.txs.length === 0 && /Only the owner/.test(w.last("answer")!.text!));
  const quiet = w.said.length;
  await w.pm("AAA 50 108.5", STRANGER);
  ok("nor does a stranger's message", w.said.length === quiet && w.drafts.size === 1);
  await handleUpdate({ update_id: 1, channel_post: { message_id: 1, chat: { id: -100999, type: "channel" }, text: "AAA 50 108.5" } }, { ...({} as Deps), chatId: CHANNEL });
  ok("nor another channel", true);
  await w.pm("AAA 10 109");
  ok("the owner can write to the bot itself too", /Add this trade\?/.test(w.last()!.text!) && w.last()!.chat === String(OWNER));
  await w.tap("Add");
  ok("and is answered there", w.live().length === 1 && w.last("edit")!.chat === String(OWNER));
  await w.pm("hello");
  ok("where words get a hint", /did not see a trade/.test(w.last()!.text!) || /Saved as your reason/.test(w.last()!.text!), w.last()!.text);
  await w.group("AAA 10 109", STRANGER);
  ok("in a group, only the owner", w.drafts.size === 2);
  await w.pm("/help");
  ok("help", /Send me a trade/.test(w.last()!.text!));
  await w.post("", { photo: [{}] });
  ok("a picture", /cannot read pictures/.test(w.last()!.text!));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main();
