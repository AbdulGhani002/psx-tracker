import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { uid } from "@/lib/auth/uid";
import { exportBackup, faultsIn, restoreBackup } from "@/lib/backup";

export const dynamic = "force-dynamic";

const MAX_RESTORE_BYTES = 50 * 1024 * 1024; // 50 MB

// GET /api/backup: everything in the account, in one JSON file (lib/backup).
export async function GET() {
  const payload = await exportBackup(await uid());
  const stamp = payload.exportedAt.slice(0, 19).replace(/[:T]/g, "-");
  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="psx-backup-${stamp}.json"`,
      "cache-control": "no-store",
    },
  });
}

const restoreSchema = z.object({
  mode: z.enum(["replace", "merge"]).default("replace"),
  confirm: z.string().optional(),
  collections: z.record(z.array(z.record(z.any()))),
});

// POST /api/backup: load a backup file. "replace" clears what is there and
// needs {confirm: "REPLACE"}; "merge" adds and overwrites, and clears
// nothing. A file that could not load whole is refused before anything is
// written.
export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    if (raw.length > MAX_RESTORE_BYTES) return NextResponse.json({ error: "file_too_large" }, { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    const parsed = restoreSchema.parse(body);
    if (parsed.mode === "replace" && parsed.confirm !== "REPLACE") {
      return NextResponse.json({ error: "confirm_required", detail: 'Send {"confirm":"REPLACE"} to overwrite existing data.' }, { status: 400 });
    }
    const issues = faultsIn(parsed.collections);
    if (issues.length) return NextResponse.json({ error: "validation_failed", issues: issues.slice(0, 50) }, { status: 400 });
    const { ok, report } = await restoreBackup(await uid(), parsed.collections, parsed.mode);
    return NextResponse.json({ ok, mode: parsed.mode, report });
  } catch (err) {
    if (err instanceof z.ZodError) return NextResponse.json({ error: "invalid", issues: err.issues }, { status: 400 });
    return NextResponse.json({ error: "failed", detail: String(err) }, { status: 500 });
  }
}
