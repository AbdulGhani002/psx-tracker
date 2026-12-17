import "server-only";
import { createHmac } from "crypto";
import { appOrigin } from "@/lib/auth/mailer";
import { telegramCall } from "@/lib/notify/telegram";

// Telling Telegram where the bot's messages go (app/api/telegram/webhook).

const PATH = "/api/telegram/webhook";
const UPDATES = ["message", "channel_post", "callback_query"];

// What Telegram sends back with each message, so that nobody else can post
// trades to the address: made from the server's own secret and the bot's.
export function hookSecret(token: string): string {
  const key = process.env.CRON_SECRET || process.env.SESSION_SECRET || process.env.AUTH_PASSWORD || "";
  return key && token ? createHmac("sha256", key).update(`telegram:${token}`).digest("hex") : "";
}

export type HookState = { ok: boolean; on: boolean; changed?: boolean; detail?: string };

// Puts the bot's messages through to this app, or stops it. A bot that some
// other program answers for is left to it.
export async function ensureHook(token: string, on: boolean): Promise<HookState> {
  if (!token) return { ok: true, on: false };
  // A copy on a development machine must not take the bot over.
  if (process.env.NODE_ENV !== "production") return { ok: true, on: false, detail: "not on a development copy" };
  const url = `${appOrigin()}${PATH}`;
  const info = await telegramCall(token, "getWebhookInfo");
  if (!info.ok) return { ok: false, on: false, detail: info.detail };
  const at = String(info.result?.url ?? "");
  const ours = at.endsWith(PATH);
  if (at && !ours) return { ok: false, on: false, detail: "this bot answers for another program" };
  if (!on) {
    if (!at) return { ok: true, on: false };
    const r = await telegramCall(token, "deleteWebhook");
    return { ok: r.ok, on: false, changed: true, detail: r.detail };
  }
  const secret = hookSecret(token);
  if (!secret) return { ok: false, on: false, detail: "no server secret is set" };
  // Refused a moment ago: the server's secret has changed since it was set.
  const refused = /401|unauthori[sz]ed/i.test(String(info.result?.last_error_message ?? "")) && Date.now() / 1000 - Number(info.result?.last_error_date ?? 0) < 2 * 86400;
  const same = at === url && [...UPDATES].sort().join() === [...(info.result?.allowed_updates ?? [])].sort().join();
  if (same && !refused) return { ok: true, on: true };
  // One at a time, so messages are taken in the order they were sent.
  const r = await telegramCall(token, "setWebhook", { url, secret_token: secret, allowed_updates: UPDATES, max_connections: 1 });
  return { ok: r.ok, on: r.ok, changed: true, detail: r.detail };
}
