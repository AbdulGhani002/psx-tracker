import { NextRequest, NextResponse } from "next/server";
import { connectDb } from "@/lib/db";
import { UserModel } from "@/lib/models";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { Throttle } from "@/lib/auth/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const wrong = new Throttle(8);

// Settings, "Change your password": the current one opens it.
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const wait = wrong.blocked(userId);
  if (wait) return NextResponse.json({ error: "Too many wrong tries. Try again in 15 minutes." }, { status: 429, headers: { "Retry-After": String(wait) } });

  const body: any = await req.json().catch(() => ({}));
  const current = String(body?.current ?? "");
  const next = String(body?.next ?? "");
  if (next.length < 8) return NextResponse.json({ error: "The new password needs at least 8 characters." }, { status: 400 });

  await connectDb();
  const user = await UserModel.findById(userId);
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!verifyPassword(current, user.passwordHash)) {
    wrong.count(userId);
    return NextResponse.json({ error: "The current password is not right." }, { status: 400 });
  }
  if (next === current) return NextResponse.json({ error: "That is the password you have now." }, { status: 400 });
  wrong.clear(userId);
  user.passwordHash = hashPassword(next);
  user.resetToken = "";
  user.resetTokenExp = null;
  await user.save();
  return NextResponse.json({ ok: true });
}
