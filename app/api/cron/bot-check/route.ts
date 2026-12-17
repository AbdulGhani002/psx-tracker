import { NextResponse } from "next/server";
import { cronAuthorised } from "@/lib/auth/cron";
import { connectDb } from "@/lib/db";
import { AppSettingsModel } from "@/lib/models";
import { ensureHook } from "@/lib/telegram/hook";
import { telegramCall } from "@/lib/notify/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Machine-only: each user's bot takes messages for this app (lib/telegram),
// put right where it does not. Says how it stands, never whose it is.
export async function POST() {
  if (!(await cronAuthorised())) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  await connectDb();
  const all = (await AppSettingsModel.find({ telegramBotToken: { $nin: ["", null] }, telegramChatId: { $nin: ["", null] } }, { telegramBotToken: 1, telegramTrades: 1 }).lean()) as any[];
  const bots: Array<Record<string, unknown>> = [];
  for (const s of all) {
    const state = await ensureHook(s.telegramBotToken, s.telegramTrades !== false);
    const info = (await telegramCall(s.telegramBotToken, "getWebhookInfo")).result ?? {};
    bots.push({ ...state, address: info.url ?? "", waiting: info.pending_update_count ?? null, lastError: info.last_error_message ?? null, lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null });
  }
  return NextResponse.json({ ok: bots.every((b) => b.ok), bots });
}
