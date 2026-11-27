import { Card } from "@/components/ui/Card";
import { getSwingBoard } from "@/lib/swing/data";
import { SWING } from "@/lib/calculations/swing";
import { dayLabel } from "@/lib/calculations/sweep";
import { uid } from "@/lib/auth/uid";
import { fmtNum, fmtRs, fmtSignedRs } from "@/lib/format";

export const dynamic = "force-dynamic";

const n2 = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rTxt = (v: number | null | undefined) => (v == null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`);
const pct = (v: number | null | undefined, d = 0) => (v == null ? "–" : `${(v * 100).toFixed(d)}%`);
const tone = (v: number) => ({ color: v >= 0 ? "var(--positive)" : "var(--negative)" });

// The swing rulebook on the KSE-100 (lib/swing): the buys for the next
// session, the shares in a pullback, the paper book that trades every signal,
// and the rules over the past.
export default async function SwingPage() {
  const b = await getSwingBoard(await uid());
  const sc = b.scan;
  const bt = b.backtest;
  const paperDone = b.stats.trades;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted mb-3">
        {sc ? (
          <>
            <span>
              Market filter{" "}
              <span className="pill" data-tone={sc.market?.on ? "positive" : "negative"}>{sc.market?.on ? "on" : "off"}</span>{" "}
              {sc.market ? `KSE-100 ${fmtNum(Math.round(sc.market.close))} against its 200-day ${fmtNum(sc.market.ma)}` : ""}
            </span>
            <span>Close of {dayLabel(sc.day)}</span>
            <span>Capital {fmtRs(sc.capital)}, a tenth of the book</span>
            <span>Risk {sc.riskPct}% a trade, {fmtRs(sc.riskRs)}</span>
            {sc.breaker && <span className="pill" data-tone="amber">{sc.breaker}</span>}
          </>
        ) : (
          <span>The first scan runs once tonight's closing prices are in.</span>
        )}
      </div>

      <Card title="Buy next session" eyebrow="Limit order; none if it opens 2% higher" className="mb-3">
        {sc && sc.buys.length ? (
          <div className="overflow-x-auto -mx-2">
            <table className="table-zar">
              <thead>
                <tr><th>Share</th><th>Sector</th><th className="text-right">Close</th><th className="text-right">Buy at or under</th><th className="text-right">Stop</th><th className="text-right">Stop away</th><th className="text-right">Shares</th><th className="text-right">Cost</th><th className="text-right">Risk</th><th className="text-right">Beat index by</th></tr>
              </thead>
              <tbody>
                {sc.buys.map((x) => (
                  <tr key={x.symbol}>
                    <td className="font-semibold">{x.symbol}</td>
                    <td className="text-muted">{x.sector}</td>
                    <td className="text-right mono-num">{n2(x.close)}</td>
                    <td className="text-right mono-num font-semibold">{n2(x.limit)}</td>
                    <td className="text-right mono-num">{n2(x.stop)}</td>
                    <td className="text-right mono-num">{x.stopPct.toFixed(1)}%</td>
                    <td className="text-right mono-num">{fmtNum(x.shares)}</td>
                    <td className="text-right mono-num">{fmtRs(x.cost)}</td>
                    <td className="text-right mono-num">{fmtRs(x.riskRs)}</td>
                    <td className="text-right mono-num">{x.rs.toFixed(1)} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-[13px] text-muted">{sc?.market && !sc.market.on ? "None: the KSE-100 is under its 200-day average, so no new buys." : "None for the next session."}</div>
        )}
        {sc && sc.passed.length > 0 && (
          <div className="text-[12px] text-muted mt-3">Signals not taken: {sc.passed.map((p) => `${p.symbol} (${p.why})`).join(", ")}</div>
        )}
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3">
        <Card title="Watch" eyebrow="In a pullback: a buy if it closes above">
          {sc && sc.watch.length ? (
            <table className="table-zar">
              <thead>
                <tr><th>Share</th><th className="text-right">Close</th><th className="text-right">Closes above</th><th className="text-right">20-day</th><th className="text-right">Days back</th></tr>
              </thead>
              <tbody>
                {sc.watch.map((w) => (
                  <tr key={w.symbol}>
                    <td className="font-semibold">{w.symbol}</td>
                    <td className="text-right mono-num">{n2(w.close)}</td>
                    <td className="text-right mono-num font-semibold">{n2(w.trigger)}</td>
                    <td className="text-right mono-num">{n2(w.ma20)}</td>
                    <td className="text-right mono-num">{w.pullbackDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-[13px] text-muted">No share in a pullback that fits.</div>
          )}
        </Card>

        <Card title="Open, paper" eyebrow={`Every signal traded at the next open, ${SWING.costRoundTripPct}% a round trip`}>
          {sc && sc.open.length ? (
            <table className="table-zar">
              <thead>
                <tr><th>Share</th><th className="text-right">In at</th><th className="text-right">Stop</th><th className="text-right">Shares</th><th className="text-right">Close</th><th className="text-right">Now</th><th>Next</th></tr>
              </thead>
              <tbody>
                {sc.open.map((o) => (
                  <tr key={o.symbol}>
                    <td className="font-semibold">{o.symbol}</td>
                    <td className="text-right mono-num">{n2(o.entry)}</td>
                    <td className="text-right mono-num">{n2(o.stop)}</td>
                    <td className="text-right mono-num">{fmtNum(o.left)}</td>
                    <td className="text-right mono-num">{n2(o.close)}</td>
                    <td className="text-right mono-num" style={tone(o.r)}>{rTxt(o.r)}</td>
                    <td className="text-muted text-[12px]">{o.exitNext ? `sell at the open: ${o.exitNext}` : o.partial ? "half sold, stop at entry" : `${o.sessions} sessions`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-[13px] text-muted">Nothing open.</div>
          )}
        </Card>
      </div>

      <Card title="Closed, paper" eyebrow={b.startedOn ? `Since ${dayLabel(b.startedOn)}: ${paperDone} of 20 paper setups before going live at ${SWING.riskPctFirst}%` : "Paper trades"} className="mb-3">
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] mb-3">
          <span>Trades <b className="mono-num">{b.stats.trades}</b></span>
          <span>Won <b className="mono-num">{pct(b.stats.winRate)}</b></span>
          <span>Average win <b className="mono-num">{rTxt(b.stats.avgWinR)}</b></span>
          <span>Average loss <b className="mono-num">{b.stats.avgLossR == null ? "–" : `-${b.stats.avgLossR.toFixed(2)}R`}</b></span>
          <span>Expectancy <b className="mono-num" style={tone(b.stats.expectancyR ?? 0)}>{rTxt(b.stats.expectancyR)}</b> a trade</span>
          <span>Result <b className="mono-num" style={tone(b.stats.pnl)}>{fmtSignedRs(b.stats.pnl)}</b></span>
        </div>
        {b.closed.length ? (
          <div className="overflow-x-auto -mx-2">
            <table className="table-zar">
              <thead>
                <tr><th>Share</th><th>In</th><th>Out</th><th className="text-right">Entry</th><th className="text-right">Exit</th><th className="text-right">R</th><th className="text-right">Rs</th><th>Why</th></tr>
              </thead>
              <tbody>
                {b.closed.map((c, k) => (
                  <tr key={`${c.symbol}${c.exitDate}${k}`}>
                    <td className="font-semibold">{c.symbol}</td>
                    <td className="text-muted">{dayLabel(c.entryDate).slice(4)}</td>
                    <td className="text-muted">{dayLabel(c.exitDate).slice(4)}</td>
                    <td className="text-right mono-num">{n2(c.entry)}</td>
                    <td className="text-right mono-num">{n2(c.exit)}</td>
                    <td className="text-right mono-num" style={tone(c.r)}>{rTxt(c.r)}</td>
                    <td className="text-right mono-num" style={tone(c.pnl)}>{fmtSignedRs(c.pnl)}</td>
                    <td className="text-muted text-[12px]">{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-[13px] text-muted">No trade closed yet.</div>
        )}
      </Card>

      <Card title="Backtest" eyebrow="Signal at the close, fill at the next open, 0.5% a round trip; the last three years unseen" className="mb-3">
        {bt ? (
          <>
            <div className="text-[12.5px] text-muted mb-3">
              {dayLabel(bt.from)} {bt.from.slice(0, 4)} to {dayLabel(bt.to)} {bt.to.slice(0, 4)}, {bt.names} of today's KSE-100 shares, {fmtNum(bt.tradeCount)} trades. Rs 500,000 became {fmtRs(bt.end)}
              {bt.cagrPct != null ? `, ${bt.cagrPct.toFixed(1)}% a year` : ""}, worst fall {bt.maxDdPct.toFixed(1)}%{bt.halted ? `, stopped by the 20% breaker on ${bt.halted}` : ""}.
            </div>
            <div className="overflow-x-auto -mx-2 mb-3">
              <table className="table-zar">
                <thead>
                  <tr><th></th><th className="text-right">Trades</th><th className="text-right">Won</th><th className="text-right">Average win</th><th className="text-right">Average loss</th><th className="text-right">Expectancy</th></tr>
                </thead>
                <tbody>
                  {[["Before " + bt.holdoutFrom.slice(0, 7), bt.inSample], ["Last three years, unseen", bt.holdout]].map(([label, st]: any) => (
                    <tr key={label}>
                      <td className="font-semibold">{label}</td>
                      <td className="text-right mono-num">{st.trades}</td>
                      <td className="text-right mono-num">{pct(st.winRate)}</td>
                      <td className="text-right mono-num">{rTxt(st.avgWinR)}</td>
                      <td className="text-right mono-num">{st.avgLossR == null ? "–" : `-${st.avgLossR.toFixed(2)}R`}</td>
                      <td className="text-right mono-num" style={tone(st.expectancyR ?? 0)}>{rTxt(st.expectancyR)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2 text-[12px] mb-3">
              {bt.byYear.map((y) => (
                <span key={y.year} className="pill" data-tone={y.returnPct >= 0 ? "positive" : "negative"} title={`${y.trades} trades, ${rTxt(y.expectancyR)} a trade`}>
                  {y.year} {y.returnPct >= 0 ? "+" : ""}{y.returnPct.toFixed(1)}%
                </span>
              ))}
            </div>
            <div className="text-[11.5px] text-muted">
              Highs and lows before 23 Sep 2026 are estimated from the close and the day's average price (real ones sat {(bt.cal.up * 100).toFixed(1)}% above and {(bt.cal.down * 100).toFixed(1)}% below them), and the shares are today's KSE-100, so the past is kinder than it was. No board meeting dates before then.
            </div>
          </>
        ) : (
          <div className="text-[13px] text-muted">The backtest runs tonight with the evening scan.</div>
        )}
      </Card>

      <Card title="The rules">
        <ul className="text-[12.5px] leading-relaxed list-disc pl-5 text-muted">
          <li>Capital: a tenth of the book in rupees, never topped up after losses, resized once a year.</li>
          <li>Shares: the KSE-100 above Rs {SWING.minPrice}, trading over Rs {SWING.minTurnover / 1e6} million a day. New buys only while the KSE-100 is above its 200-day average.</li>
          <li>Setup: above a rising 50-day, the 50-day above the 200-day, beating the index over three months, then a {SWING.pullbackMin} to {SWING.pullbackMax} day pullback toward the 20-day on lighter volume.</li>
          <li>Entry: the first close above the day before's high; buy next session with a limit, none if it opens {SWING.gapSkipPct}% higher.</li>
          <li>Stop: under the pullback low and at least {SWING.atrMult} ATR from entry; more than {SWING.maxStopPct}% away, no trade.</li>
          <li>Size: risk {SWING.riskPctFirst}% for the first {SWING.firstTrades} trades, then {SWING.riskPctAfter}%; at most {SWING.maxSharePct}% of capital in a share.</li>
          <li>Exits: half at +{SWING.partialR}R with the stop to entry, the rest on a close under the 20-day; out after {SWING.timeStopSessions} sessions under +{SWING.timeStopR}R; out before a results board meeting unless above +{SWING.boardKeepR}R.</li>
          <li>Limits: {SWING.maxPositions} open, {SWING.maxPerSector} a sector, never added to. Breakers: {SWING.lossesToPause} losses in a row pause a week; {SWING.ddHalvePct}% under the peak halves the risk; {SWING.ddPaperPct}% means a month of paper; {SWING.ddStopPct}% stops it for a review.</li>
          <li>Judge after 50 live trades: the expectancy has to beat what the money earns in the long-term book.</li>
        </ul>
      </Card>
    </div>
  );
}
