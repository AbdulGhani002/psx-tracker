import "server-only";
import { createHash } from "crypto";
import { AppSettingsModel, UserModel } from "@/lib/models";
import { sendTelegram, telegramCall } from "@/lib/notify/telegram";
import { appOrigin, resetEmailHtml, sendEmail } from "./mailer";
import { randomToken } from "./password";

// The link that sets a new password: once, within the hour. The database
// keeps only a hash of it, so a copy of the database opens nothing.

const HOUR = 3600_000;
const AGAIN_AFTER = 2 * 60_000; // one link at a time, however often it is asked for

export const resetHash = (token: string) => createHash("sha256").update(token).digest("hex");

// The link goes only to a chat nobody else reads: a private chat with the
// bot, or a channel or group with one person in it besides the bot.
export async function readByOwnerOnly(token: string, chatId: string): Promise<boolean> {
  if (!token || !chatId) return false;
  if (/^\d+$/.test(chatId)) return true;
  const [count, admins] = await Promise.all([telegramCall(token, "getChatMemberCount", { chat_id: chatId }), telegramCall(token, "getChatAdministrators", { chat_id: chatId })]);
  const people = Array.isArray(admins.result) ? admins.result.filter((a: any) => a?.user && !a.user.is_bot) : [];
  return count.ok && admins.ok && Number(count.result) <= 2 && people.length === 1;
}

export async function sendResetLink(email: string): Promise<"telegram" | "email" | "none"> {
  const user = email ? await UserModel.findOne({ email }) : null;
  if (!user) return "none";
  const now = Date.now();
  if (user.resetToken && user.resetTokenExp && user.resetTokenExp.getTime() - HOUR > now - AGAIN_AFTER) return "none";
  const token = randomToken();
  user.resetToken = resetHash(token);
  user.resetTokenExp = new Date(now + HOUR);
  await user.save();

  const link = `${appOrigin()}/reset-password?token=${token}`;
  const s: any = await AppSettingsModel.findOne({ userId: String(user._id) }, { telegramBotToken: 1, telegramChatId: 1 }).lean();
  const bot = String(s?.telegramBotToken ?? "");
  const chat = String(s?.telegramChatId ?? "").trim();
  if (await readByOwnerOnly(bot, chat)) {
    const r = await sendTelegram(bot, chat, `🔑 <b>Set a new password</b>\nThis link works once, for an hour:\n${link}\nIf you didn't ask for it, do nothing.`);
    if (r.ok) return "telegram";
    console.error("[reset] Telegram refused the link:", r.detail);
  }
  return (await sendEmail(email, "Reset your password · PSX Portfolio", resetEmailHtml(link))) ? "email" : "none";
}
