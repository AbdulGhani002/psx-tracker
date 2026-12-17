import { NextRequest, NextResponse, after } from "next/server";
import { connectDb } from "@/lib/db";
import { sendResetLink } from "@/lib/auth/reset";
import { Throttle, clientIp } from "@/lib/auth/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const asked = new Throttle(6);

// The answer is the same, and as fast, whether or not the email has an
// account: the link is sent after it.
export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const wait = asked.blocked(ip);
  if (wait) return NextResponse.json({ error: "Too many requests. Try again later." }, { status: 429, headers: { "Retry-After": String(wait) } });
  asked.count(ip);

  const body: any = await req.json().catch(() => ({}));
  const email = String(body?.email ?? "").toLowerCase().trim();
  after(async () => {
    try {
      await connectDb();
      await sendResetLink(email);
    } catch (e) {
      console.error("[reset] not sent:", String(e).slice(0, 200));
    }
  });
  return NextResponse.json({ ok: true });
}
