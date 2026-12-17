import { NextRequest, NextResponse } from "next/server";
import { connectDb } from "@/lib/db";
import { UserModel } from "@/lib/models";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, verifySession, SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/auth/session";
import { Throttle, clientIp } from "@/lib/auth/throttle";
import { verifyTurnstile } from "@/lib/auth/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const wrong = new Throttle(12);

function cookieSecure(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  return proto ? proto === "https" : true;
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const wait = wrong.blocked(ip);
  if (wait) return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429, headers: { "Retry-After": String(wait) } });

  const body = await req.json().catch(() => ({}) as Record<string, unknown>);
  // Bot check (no-op unless TURNSTILE_SECRET_KEY is set). Done before the
  // password check so it doesn't burn a brute-force attempt.
  if (!(await verifyTurnstile(String((body as any).turnstileToken ?? ""), ip))) {
    return NextResponse.json({ error: "Bot check failed. Please try again." }, { status: 403 });
  }
  // Accept `email` (new) or `username` (legacy form field).
  const email = String((body as any).email ?? (body as any).username ?? "").toLowerCase().trim();
  const password = String((body as any).password ?? "");
  const remember = (body as any).remember !== false;

  await connectDb();
  const user = await UserModel.findOne({ email });
  if (!user || !verifyPassword(password, user.passwordHash)) {
    wrong.count(ip);
    return NextResponse.json({ error: "Wrong email or password." }, { status: 401 });
  }

  wrong.clear(ip);
  user.lastLoginAt = new Date();
  await user.save().catch(() => {});

  const maxAge = remember ? SESSION_MAX_AGE_SEC : 12 * 60 * 60;
  const token = await createSession(String(user._id), maxAge);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure(req),
    sameSite: "lax",
    path: "/",
    ...(remember ? { maxAge: SESSION_MAX_AGE_SEC } : {}),
  });
  return res;
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = await verifySession(token);
  return NextResponse.json({ authenticated: !!session });
}
