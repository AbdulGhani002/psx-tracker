import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { CompanyMark } from "@/components/ui/CompanyMark";
import { GainLines } from "@/components/charts/GainLines";
import { fmtDate, fmtInt, fmtRs, fmtSignedRs } from "@/lib/format";
import type { VsView } from "@/lib/analytics/vs-index";

// The shares against the same money in the KSE-100: the two gains, the line
// of each, and the difference share by share. The shares whose difference is
// under a hundredth of the largest (Rs 1,000 at the least) are folded away.

type Row = VsView["rows"][number];
const tone = (v: number) => (v >= 0 ? "positive" : "negative") as "positive" | "negative";
const color = (v: number) => `var(--${tone(v)})`;
const plain = (v: number) => `${v < 0 ? "−" : "+"}${fmtInt(Math.abs(v))}`;

// One closing line a month, the last day the series has in it.
function monthEnds(line: VsView["line"]): VsView["line"] {
  return line.filter((p, i) => i === line.length - 1 || p.date.slice(0, 7) !== line[i + 1].date.slice(0, 7)).reverse();
}

function Share({ r, most }: { r: Row; most: number }) {
  const wide = `${Math.max(1, (Math.abs(r.ahead) / most) * 50)}%`;
  return (
    <tr>
      <td>
        <div className="flex items-center gap-2.5">
          <span className="hidden sm:inline-flex"><CompanyMark symbol={r.symbol} sector={r.sector} size="sm" /></span>
          <div className="min-w-0">
            <Link href={`/holdings/${r.symbol}`} className="font-semibold hover:text-[var(--accent-deep)]">{r.symbol}</Link>
            {r.held ? <div className="text-[11px] text-muted hidden sm:block">{r.name}</div> : <div className="text-[11px] text-muted">Sold</div>}
          </div>
        </div>
      </td>
      <td className="text-right mono-num hidden md:table-cell">{fmtRs(r.paid)}</td>
      <td className="text-right mono-num">
        {fmtSignedRs(r.gain)}
        <div className="text-[11px] text-muted sm:hidden">KSE-100 {fmtSignedRs(r.index)}</div>
      </td>
      <td className="text-right mono-num hidden sm:table-cell">{fmtSignedRs(r.index)}</td>
      <td className="hidden lg:table-cell" style={{ width: "22%" }}>
        <div className="relative h-2">
          <div className="absolute inset-y-0" style={{ ...(r.ahead >= 0 ? { left: "50%" } : { right: "50%" }), width: wide, background: color(r.ahead), borderRadius: r.ahead >= 0 ? "0 4px 4px 0" : "4px 0 0 4px" }} />
          <div className="absolute -top-1 -bottom-1 left-1/2 w-px" style={{ background: "var(--rule-strong)" }} />
        </div>
      </td>
      <td className="text-right mono-num font-semibold" style={{ color: color(r.ahead) }}>{fmtSignedRs(r.ahead)}</td>
    </tr>
  );
}

export function VsIndexView({ v }: { v: VsView }) {
  const most = Math.max(1, ...v.rows.map((r) => Math.abs(r.ahead)));
  const small = Math.max(1, Math.round(most / 100_000)) * 1000;
  const main = v.rows.filter((r) => Math.abs(r.ahead) >= small);
  const rest = v.rows.filter((r) => Math.abs(r.ahead) < small);
  const sum = rest.reduce((s, r) => s + r.ahead, 0);
  const head = (
    <thead>
      <tr><th>Share</th><th className="text-right hidden md:table-cell">Paid in</th><th className="text-right">Gain</th><th className="text-right hidden sm:table-cell">In the KSE-100</th><th className="hidden lg:table-cell"></th><th className="text-right">Difference</th></tr>
    </thead>
  );
  return (
    <div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger">
        <StatCard label="Your shares" value={fmtSignedRs(v.gain)} tone={tone(v.gain)} hint={`Since ${fmtDate(v.from)}`} />
        <StatCard label="KSE-100, same money" value={fmtSignedRs(v.index)} tone={tone(v.index)} hint={`To ${fmtDate(v.to)}`} />
        <StatCard label={v.ahead >= 0 ? "Ahead of the KSE-100 by" : "Behind the KSE-100 by"} value={fmtRs(Math.abs(v.ahead))} tone={tone(v.ahead)} />
        <StatCard label="At SBP's policy rate" value={fmtSignedRs(v.policy)} hint="Before tax" />
      </div>
      {v.line.length > 1 && (
        <Card className="mt-3" title="Gain in rupees">
          <GainLines points={v.line} />
          <details className="mt-3 text-[12.5px] text-muted">
            <summary className="cursor-pointer font-medium">Month by month</summary>
            <div className="overflow-x-auto mt-2 -mx-2">
              <table className="table-zar [&_td]:!px-2 [&_th]:!px-2">
                <thead><tr><th>Month</th><th className="text-right">Shares</th><th className="text-right">KSE-100</th><th className="text-right">Difference</th></tr></thead>
                <tbody>
                  {monthEnds(v.line).map((p) => (
                    <tr key={p.date} className="text-[var(--ink)]">
                      <td className="whitespace-nowrap">{fmtDate(p.date).slice(3)}</td>
                      <td className="text-right mono-num">{plain(p.shares)}</td>
                      <td className="text-right mono-num">{plain(p.index)}</td>
                      <td className="text-right mono-num" style={{ color: color(p.shares - p.index) }}>{plain(p.shares - p.index)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Card>
      )}
      <Card className="mt-3" title="Share by share">
        <div className="overflow-x-auto -mx-2">
          <table className="table-zar">
            {head}
            <tbody>{main.map((r) => <Share key={r.symbol} r={r} most={most} />)}</tbody>
          </table>
        </div>
        {rest.length > 0 && (
          <details className="mt-3 text-[12.5px] text-muted">
            <summary className="cursor-pointer font-medium">{`${rest.length} more within ${fmtRs(small)} of the index, ${fmtSignedRs(sum)} together`}</summary>
            <div className="overflow-x-auto mt-2 -mx-2 text-[var(--ink)]">
              <table className="table-zar">
                {head}
                <tbody>{rest.map((r) => <Share key={r.symbol} r={r} most={most} />)}</tbody>
              </table>
            </div>
          </details>
        )}
        {v.unpriced.length > 0 && <div className="text-[12px] mt-3" style={{ color: "var(--amber)" }}>Left out, no price: {v.unpriced.join(", ")}.</div>}
        <div className="text-[11.5px] text-muted mt-3">Every buy puts the same rupees in the KSE-100 at that day's close; every sale and dividend takes them out. The index counts its own dividends.</div>
      </Card>
    </div>
  );
}
