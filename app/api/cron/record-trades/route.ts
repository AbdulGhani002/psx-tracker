import { NextResponse } from "next/server";
import { z } from "zod";
import { cronAuthorised } from "@/lib/auth/cron";
import { connectDb } from "@/lib/db";
import { runAsUser } from "@/lib/auth/current-user";
import { getAllUserIds } from "@/lib/data";
import { HoldingModel, TransactionModel } from "@/lib/models";
import { deriveFromTransactions } from "@/lib/calculations";
import { writeRows } from "@/lib/ledger/write";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Machine-only: a broker statement's buys and sells for one user, written as
// the Add trade form writes them (lib/ledger/write). A trade whose note is
// already on the ledger is left alone, so a statement can be sent twice.
// Body {user: n, trades}.

const trade = z.object({
  symbol: z.string().min(1).transform((s) => s.toUpperCase().trim()),
  type: z.enum(["BUY", "SELL"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shares: z.number().positive(),
  pricePerShare: z.number().positive(),
  fees: z.number().min(0).default(0),
  notes: z.string().min(1),
});
const body = z.object({ user: z.number().int().min(0).default(0), trades: z.array(trade).min(1).max(50) });

export async function POST(req: Request) {
  if (!(await cronAuthorised())) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  let p: z.infer<typeof body>;
  try {
    p = body.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "invalid", detail: String(e).slice(0, 300) }, { status: 400 });
  }
  await connectDb();
  const ids = await getAllUserIds();
  const userId = ids[Math.min(ids.length - 1, p.user)];
  if (!userId) return NextResponse.json({ ok: false, error: "no users" });
  const out = await runAsUser(userId, async () => {
    const rows: Array<Record<string, unknown>> = [];
    for (const t of p.trades) {
      const base = { symbol: t.symbol, notes: t.notes };
      if (await TransactionModel.exists({ userId, symbol: t.symbol, notes: t.notes, deletedAt: null })) {
        rows.push({ ...base, status: "already on the ledger" });
        continue;
      }
      if (t.type === "SELL") {
        const held = deriveFromTransactions((await TransactionModel.find({ userId, symbol: t.symbol, deletedAt: null }).lean()) as any).shares;
        if (t.shares > held + 1e-6) {
          rows.push({ ...base, status: `not written: ${held} held` });
          continue;
        }
      }
      const w = await writeRows([{ row: { kind: "trade", side: t.type, symbol: t.symbol, date: t.date, shares: t.shares, price: t.pricePerShare, fees: t.fees, notes: t.notes }, at: Date.now() }]);
      const [made, h] = (await Promise.all([TransactionModel.findById(w.txIds[0], { netAmount: 1 }).lean(), HoldingModel.findOne({ userId, symbol: t.symbol }, { currentShares: 1, avgCostBasis: 1, parked: 1 }).lean()])) as any[];
      rows.push({ ...base, status: "written", id: w.txIds[0], netAmount: made?.netAmount, parked: !!h?.parked, sharesNow: h?.currentShares, avgCost: Math.round(Number(h?.avgCostBasis ?? 0) * 100) / 100 });
    }
    return { rows };
  });
  return NextResponse.json({ ok: true, ...out });
}
