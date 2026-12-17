import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { connectDb } from "@/lib/db";
import { AppSettingsModel } from "@/lib/models";
import { runAsUser } from "@/lib/auth/current-user";
import { handleUpdate, sameChat } from "@/lib/telegram/bot";
import { liveDeps } from "@/lib/telegram/live";
import { hookSecret } from "@/lib/telegram/hook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && a.length > 0 && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Telegram posts here what is sent to a user's bot. The secret it carries
// (lib/telegram/hook) says whose bot it is; without one nothing is read.
// Always answered with 200 after that: Telegram repeats what it is refused.
export async function POST(req: Request) {
  const given = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!given) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await connectDb();
  const all = (await AppSettingsModel.find({ telegramBotToken: { $nin: ["", null] }, userId: { $nin: ["", null] } }, { userId: 1, telegramBotToken: 1, telegramChatId: 1, telegramTrades: 1 }).lean()) as any[];
  const bots = all.filter((s) => same(given, hookSecret(s.telegramBotToken)));
  if (!bots.length) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const update = await req.json().catch(() => null);
  const chat = update?.message?.chat ?? update?.channel_post?.chat ?? update?.callback_query?.message?.chat;
  // Two accounts can share a bot: the one whose chat it is, then the first.
  const s = bots.find((b) => chat && b.telegramChatId && sameChat(chat, b.telegramChatId)) ?? bots[0];
  if (chat && s.telegramChatId && s.telegramTrades !== false) {
    await runAsUser(String(s.userId), () => handleUpdate(update, liveDeps(s.telegramBotToken, String(s.telegramChatId).trim()))).catch((e) => console.error(`[telegram] update ${update?.update_id} failed:`, String(e?.stack ?? e).replace(/bot\d+:[\w-]+/g, "bot***").slice(0, 600)));
  }
  return NextResponse.json({ ok: true });
}
