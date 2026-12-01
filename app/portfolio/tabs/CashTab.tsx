import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { FundsManager } from "@/app/funds/FundsManager";
import { SavingsManager } from "@/app/funds/SavingsManager";
import { FixedIncomeManager } from "@/app/funds/FixedIncomeManager";
import { StatementCard } from "@/app/funds/StatementCard";
import { CashForm } from "./CashForm";
import { CashCalendarCard } from "./CashCalendarCard";
import { getCashCalendar } from "@/lib/cash-calendar";
import { getCashSummary, getCashEntries, getMutualFundsValued, getSavingsValued, getEffectiveInflationPct, getAppSettings, getFixedIncomeValued } from "@/lib/data";
import { whtPct } from "@/lib/calculations/pk-tax";
import { fmtRs, fmtSignedRs, fmtDate } from "@/lib/format";

// Cash: the brokerage ledger the way Zar keeps it (deposits, withdrawals,
// the balance) and, under it, the money-market funds, savings accounts, fixed
// deposits, and T-bills and sukuks that are this portfolio's cash in all but
// name. Each can be added from Add trade, under Cash.
export async function CashTab() {
  const [cash, entries, funds, savings, inf, settings, fixed, cal] = await Promise.all([getCashSummary(), getCashEntries(), getMutualFundsValued(), getSavingsValued(), getEffectiveInflationPct(), getAppSettings(), getFixedIncomeValued().catch(() => []), getCashCalendar().catch(() => null)]);
  const fundValue = funds.reduce((s, f) => s + f.value, 0);
  const fundCost = funds.reduce((s, f) => s + f.cost, 0);
  const fundRealized = funds.reduce((s, f) => s + (f.realized ?? 0), 0);
  const fundGain = fundValue - fundCost + fundRealized;
  const savingsValue = savings.reduce((s, a) => s + a.balance, 0);
  const weightedYield = fundValue > 0 ? funds.reduce((s, f) => s + (f.annualYieldPct ?? 0) * f.value, 0) / fundValue : 0;
  const fundTrades = funds.flatMap((f) => (f.trades ?? []).map((t) => ({ ...t, fund: f.name }))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
  // Recorded entries and the automatic deposits (buys past the cash there was,
  // the rest added that day), newest day first.
  const dayOf = (d: unknown) => new Date(String(d)).toISOString().slice(0, 10);
  const history = [
    ...cash.topUps.map((t) => ({ key: `auto-${t.date}`, day: t.date, date: t.date, auto: true, type: "DEPOSIT" as const, amount: t.amount, notes: t.reason })),
    ...entries.map((e) => ({ key: e._id, day: dayOf(e.date), date: e.date, auto: false, type: e.type, amount: e.amount, notes: e.notes })),
  ].sort((a, b) => b.day.localeCompare(a.day));
  const totalDeposits = cash.deposits + cash.impliedDeposits;

  return (
    <div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 stagger">
        <StatCard label="Net deposits" value={fmtRs(totalDeposits - cash.withdrawals)} hint="Deposits less withdrawals" />
        <StatCard label="Total deposits" value={fmtRs(totalDeposits)} hint={cash.impliedDeposits > 0 ? `${fmtRs(cash.impliedDeposits)} of it added automatically on ${cash.topUps.length} day${cash.topUps.length === 1 ? "" : "s"} the buys came to more than the cash` : undefined} />
        <StatCard label="Total withdrawals" value={fmtRs(cash.withdrawals)} />
        <StatCard label="Brokerage balance" value={fmtRs(cash.balance)} tone={cash.balance < 0 ? "negative" : undefined} hint={cash.cgtWithheld > 0 ? `After ${fmtRs(cash.cgtWithheld)} of CGT taken out of your sales` :`Deposits and sale proceeds less buys and withdrawals${cash.dividendsCollected > 0 ? `; dividends (${fmtRs(cash.dividendsCollected)}) go to your bank` : ""}`} />
      </div>

      {cal && <CashCalendarCard cal={cal} />}

      <Card className="mt-3" title="Cash history" eyebrow={`${entries.length} recorded, ${cash.topUps.length} automatic`} action={<CashForm />}>
        {history.length === 0 ? (
          <div className="text-[12px] text-muted">No deposits or withdrawals yet.</div>
        ) : (
          <div className="overflow-x-auto -mx-2">
            <table className="table-zar">
              <thead><tr><th>Date</th><th>Type</th><th className="text-right">Amount (PKR)</th><th>Description</th></tr></thead>
              <tbody>
                {history.map((e) => (
                  <tr key={e.key}>
                    <td className="mono-num text-muted">{fmtDate(e.date)}</td>
                    <td>
                      <span className="pill" data-tone={e.type === "DEPOSIT" ? "positive" : "negative"}>{e.type === "DEPOSIT" ? "Deposit" : "Withdrawal"}</span>
                      {e.auto && <span className="text-[11px] text-muted ml-1.5">automatic</span>}
                    </td>
                    <td className="text-right mono-num font-medium" style={{ color: e.type === "DEPOSIT" ? "var(--positive)" : "var(--negative)" }}>{fmtSignedRs(e.type === "DEPOSIT" ? e.amount : -e.amount)}</td>
                    <td className="text-muted">{e.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cash.topUps.length > 0 && (
          <p className="text-[12px] text-muted mt-3 leading-relaxed">
            Buys use the cash there is first. Whatever they need beyond it is counted as money you added that day, so deposits always cover what you bought.
          </p>
        )}
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5 stagger">
        <StatCard label="Money-market funds" value={fmtRs(fundValue)} hint={weightedYield > 0 ? `Published yield ${weightedYield.toFixed(2)}%` : undefined} />
        <StatCard label="Fund cost" value={fmtRs(fundCost)} />
        <StatCard label="Fund gain" value={fmtSignedRs(fundGain)} tone={fundGain >= 0 ? "positive" : "negative"} hint={fundRealized !== 0 ? `Held ${fmtSignedRs(fundValue - fundCost)} · redeemed ${fmtSignedRs(fundRealized)}` : undefined} />
        <StatCard label="Savings" value={fmtRs(savingsValue)} />
      </div>

      <Card className="mt-3" title="Mutual funds" eyebrow="Units you hold, valued at today's NAV from MUFAP" action={<Link href="/transactions/new?asset=fund" className="btn-green !py-1.5 text-[12px]">+ Buy units</Link>}>
        <FundsManager funds={funds} inflationPct={inf.pct} dividendWhtPct={whtPct("dividend", settings as any)} />
        <div className="mt-4">
          <StatementCard />
        </div>
      </Card>

      {fundTrades.length > 0 && (
        <Card className="mt-3" title="Fund trades" eyebrow="Units bought and redeemed through the trade form">
          <div className="overflow-x-auto -mx-2">
            <table className="table-zar">
              <thead><tr><th>Date</th><th>Fund</th><th>Side</th><th className="text-right">Units</th><th className="text-right">NAV</th><th className="text-right">Amount</th><th className="text-right">Gain</th><th>Notes</th></tr></thead>
              <tbody>
                {fundTrades.map((t, i) => (
                  <tr key={i}>
                    <td className="mono-num text-muted">{fmtDate(t.date)}</td>
                    <td className="font-semibold">{t.fund}</td>
                    <td><span className="pill" data-tone={t.side === "BUY" ? "positive" : "negative"}>{t.side === "BUY" ? "Buy" : "Redeem"}</span></td>
                    <td className="text-right mono-num">{t.units.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td>
                    <td className="text-right mono-num">{t.nav.toFixed(4)}</td>
                    <td className="text-right mono-num">{fmtRs(t.amount)}</td>
                    <td className="text-right mono-num" style={{ color: t.side === "REDEEM" ? (t.realizedGain >= 0 ? "var(--positive)" : "var(--negative)") : "var(--muted)" }}>{t.side === "REDEEM" ? fmtSignedRs(t.realizedGain) : ""}</td>
                    <td className="text-muted">{t.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="mt-3" title="Savings accounts" eyebrow="Profit accrues daily on the balance and rate you set">
        <SavingsManager accounts={savings} inflationPct={inf.pct} podWhtPct={whtPct("profit-on-debt", settings as any)} />
      </Card>

      <Card className="mt-3" title="T-bills, sukuks and fixed deposits" eyebrow="Valued daily to maturity" action={<Link href="/transactions/new?asset=cash&kind=fd" className="btn-green !py-1.5 text-[12px]">+ Fixed deposit</Link>}>
        <FixedIncomeManager rows={fixed as any} taxPct={whtPct("profit-on-debt", settings as any)} />
      </Card>
    </div>
  );
}
