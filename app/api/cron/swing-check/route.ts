import { NextResponse } from "next/server";
import { cronAuthorised } from "@/lib/auth/cron";
import { connectDb } from "@/lib/db";
import { getAllUserIds } from "@/lib/data";
import { ensureSwingBacktest, getSwingBoard, swingAlerts } from "@/lib/swing/data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

// Machine-only: one user's swing book brought up to the latest close
// (lib/swing), the evening line it would send, and with {backtest: true} the
// backtest run again. Sends nothing. Body {user: n, backtest?: boolean}.
export async function POST(req: Request) {
  if (!(await cronAuthorised())) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  await connectDb();
  const body: any = await req.json().catch(() => ({}));
  const ids = await getAllUserIds();
  const id = ids[Math.max(0, Math.min(ids.length - 1, Number(body?.user ?? 0)))];
  if (!id) return NextResponse.json({ ok: false, error: "no users" });
  const t0 = Date.now();
  if (body?.backtest === true) await ensureSwingBacktest(true);
  const board = await getSwingBoard(id);
  const line = await swingAlerts(id, Date.now(), true).catch((e) => [{ key: "error", message: String(e).slice(0, 200) }]);
  const bt = board.backtest;
  return NextResponse.json({
    ok: true,
    seconds: Math.round((Date.now() - t0) / 1000),
    scan: board.scan ? { ...board.scan, watch: board.scan.watch.slice(0, 6), passed: board.scan.passed.slice(0, 10) } : null,
    paper: { startedOn: board.startedOn, taken: board.taken, stats: board.stats },
    line,
    backtest: bt ? { from: bt.from, to: bt.to, names: bt.names, trades: bt.tradeCount, end: bt.end, cagrPct: bt.cagrPct, maxDdPct: bt.maxDdPct, halted: bt.halted, inSample: bt.inSample, holdout: bt.holdout, byYear: bt.byYear, cal: bt.cal, indexFrom: bt.indexFrom } : null,
  });
}
