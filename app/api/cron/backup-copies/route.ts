import { NextResponse } from "next/server";
import { z } from "zod";
import { cronAuthorised } from "@/lib/auth/cron";
import { backupCopies, keepPcCopy } from "@/lib/backup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({ pc: z.object({ file: z.string().min(1).max(120), bytes: z.number().positive() }).optional() });

// Machine-only: the home machine says which nightly copy it has taken and
// checked (scripts/pull-backup.sh), for the Settings page and the reminder.
// An empty body only answers with what is known.
export async function POST(req: Request) {
  if (!(await cronAuthorised())) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  if (parsed.data.pc) await keepPcCopy({ ...parsed.data.pc, at: new Date().toISOString() });
  return NextResponse.json({ ok: true, ...(await backupCopies()) });
}
