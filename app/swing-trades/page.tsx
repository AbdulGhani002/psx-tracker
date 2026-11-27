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

      <Card title="Buy next session" eyebrow={`Limit order; none if it opens ${SWING.gapSkipPct}% higher`} className="mb-3">
        {sc && sc.buys.length ? (
          <>
            <div className="overflow-x-auto -mx-2">
              <table className="table-zar">
                <thead>
                  <tr><th>Share</th><th className="text-right">Close</th><th className="text-right">Buy at or under</th><th className="text-right">Stop: sell all</th><th className="text-right">TP1: sell half</th><th className="text-right">TP2: sell the rest</th><th className="text-right">Shares</th><th className="text-right">Cost</th><th className="text-right">Risk</th></tr>
                </thead>
                <tbody>
                  {sc.buys.map((x) => (
                    <tr key={x.symbol}>
                      <td>
                        <div className="font-semibold">{x.symbol}</div>
                        <div className="text-[11px] text-muted">{x.sector}</div>
                      </td>
                      <td className="text-right mono-num">
                        <div>{n2(x.close)}</div>
                        {x.volX > 0 && <div className="text-[11px] text-muted">{x.volX.toFixed(1)}x volume</div>}
                      </td>
                      <td className="text-right mono-num font-semibold">{n2(x.limit)}</td>
                      <td className="text-right mono-num">
                        <div style={{ color: "var(--negative)" }}>{n2(x.stop)}</div>
                        <div className="text-[11px] text-muted">{x.stopPct.toFixed(1)}% down</div>
                      </td>
                      <td className="text-right mono-num">
                        <div style={{ color: "var(--positive)" }}>{x.tp1 ? n2(x.tp1) : "–"}</div>
                        <div className="text-[11px] text-muted">+{SWING.partialR}R, stop to entry</div>
                      </td>
                      <td className="text-right mono-num">
                        <div>close under {x.ma20 ? n2(x.ma20) : "the 20-day"}</div>
                        <div className="text-[11px] text-muted">the 20-day, it rises</div>
                      </td>
                      <td className="text-right mono-num">{fmtNum(x.shares)}</td>
                      <td className="text-right mono-num">{fmtRs(x.cost)}</td>
                      <td className="text-right mono-num">{fmtRs(x.riskRs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[11.5px] text-muted mt-2">
              TP1 here is from the close. Once filled it is your price plus twice your price less the stop. After TP1, TP2 sells the rest at the open after the first close under the 20-day average.
            </div>
          </>
        ) : (
          <div className="text-[13px] text-muted">{sc?.market && !sc.market.on ? "None: the KSE-100 is under its 200-day average, so no new buys." : "None for the next session."}</div>
        )}
        {sc && sc.passed.length > 0 && (
          <div className="text-[12px] text-muted mt-3">Signals not taken: {sc.passed.map((p) => `${p.symbol} (${p.why})`).join(", ")}</div>
        )}
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3">
        <Card title="Watch" eyebrow={`In a pullback: a buy if it closes above, on ${SWING.triggerVolume}x its 20-day volume`}>
          {sc && sc.watch.length ? (
            <table className="table-zar">
              <thead>
                <tr><th>Share</th><th className="text-right">Close</th><th className="text-right">Closes above</th><th className="text-right">On at least</th><th className="text-right">20-day</th><th className="text-right">Days back</th></tr>
              </thead>
              <tbody>
                {sc.watch.map((w) => (
                  <tr key={w.symbol}>
                    <td className="font-semibold">{w.symbol}</td>
                    <td className="text-right mono-num">{n2(w.close)}</td>
                    <td className="text-right mono-num font-semibold">{n2(w.trigger)}</td>
                    <td className="text-right mono-num">{w.volNeed ? `${fmtNum(w.volNeed)} shares` : "–"}</td>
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
                <tr><th>Share</th><th className="text-right">In at</th><th className="text-right">Shares</th><th className="text-right">Close</th><th className="text-right">Now</th><th className="text-right">Stop: sell all</th><th className="text-right">Target</th><th>Next</th></tr>
              </thead>
              <tbody>
                {sc.open.map((o) => (
                  <tr key={o.symbol}>
                    <td className="font-semibold">{o.symbol}</td>
                    <td className="text-right mono-num">{n2(o.entry)}</td>
                    <td className="text-right mono-num">{fmtNum(o.left)}</td>
                    <td className="text-right mono-num">{n2(o.close)}</td>
                    <td className="text-right mono-num" style={tone(o.r)}>{rTxt(o.r)}</td>
                    <td className="text-right mono-num">{n2(o.stop)}</td>
                    <td className="text-right mono-num">
                      {o.partial ? (
                        <>
                          <div>TP2: close under {o.ma20 != null ? n2(o.ma20) : "the 20-day"}</div>
                          <div className="text-[11px] text-muted">half sold at TP1</div>
                        </>
                      ) : (
                        <>
                          <div style={{ color: "var(--positive)" }}>TP1 {o.tp1 != null ? n2(o.tp1) : "–"}</div>
                          <div className="text-[11px] text-muted">sell {fmtNum(Math.floor(o.left / 2))}, stop to entry</div>
                        </>
                      )}
                    </td>
                    <td className="text-muted text-[12px]">{o.exitNext ? `sell at the open: ${o.exitNext}` : `${o.sessions} sessions`}</td>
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
              {bt.names} of today's KSE-100 shares, {fmtNum(bt.tradeCount)} trades. Each period starts with its own Rs 500,000.
            </div>
            <div className="overflow-x-auto -mx-2 mb-3">
              <table className="table-zar">
                <thead>
                  <tr><th>Period</th><th className="text-right">Trades</th><th className="text-right">Won</th><th className="text-right">Average win</th><th className="text-right">Average loss</th><th className="text-right">Expectancy</th><th className="text-right">Rs 500,000 became</th><th className="text-right">A year</th><th className="text-right">Worst fall</th></tr>
                </thead>
                <tbody>
                  {[["Before", bt.inSample], ["Last three years, unseen", bt.holdout]].map(([label, sp]: any) => (
                    <tr key={label}>
                      <td>
                        <div className="font-semibold">{label}</div>
                        <div className="text-[11px] text-muted">{sp.from} to {sp.to}{sp.halted ? `, stopped by the 20% breaker ${sp.halted}` : ""}</div>
                      </td>
                      <td className="text-right mono-num">{sp.stats.trades}</td>
                      <td className="text-right mono-num">{pct(sp.stats.winRate)}</td>
                      <td className="text-right mono-num">{rTxt(sp.stats.avgWinR)}</td>
                      <td className="text-right mono-num">{sp.stats.avgLossR == null ? "–" : `-${sp.stats.avgLossR.toFixed(2)}R`}</td>
                      <td className="text-right mono-num" style={tone(sp.stats.expectancyR ?? 0)}>{rTxt(sp.stats.expectancyR)}</td>
                      <td className="text-right mono-num">{fmtRs(sp.end)}</td>
                      <td className="text-right mono-num">{sp.cagrPct == null ? "–" : `${sp.cagrPct.toFixed(1)}%`}</td>
                      <td className="text-right mono-num">{sp.maxDdPct.toFixed(1)}%</td>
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
              {bt.standIn && bt.realFrom ? ` Before ${dayLabel(bt.realFrom).slice(4)} ${bt.realFrom.slice(0, 4)} the market filter and the three-month comparison use an equal-weight index of the same shares in place of the KSE-100.` : ""}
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
          <li>Entry: the first close above the day before's high, on at least {SWING.triggerVolume} times the 20-day volume; buy next session with a limit, none if it opens {SWING.gapSkipPct}% higher.</li>
          <li>Stop: under the pullback low and at least {SWING.atrMult} ATR from entry; more than {SWING.maxStopPct}% away, no trade. The stop sells all.</li>
          <li>Size: risk {SWING.riskPctFirst}% for the first {SWING.firstTrades} trades, then {SWING.riskPctAfter}%; at most {SWING.maxSharePct}% of capital in a share.</li>
          <li>TP1: half at +{SWING.partialR}R, and the stop moves to entry. TP2: the rest at the open after the first close under the 20-day. Out before a results board meeting unless above +{SWING.boardKeepR}R.</li>
          <li>Changed on 27 Nov 2026: the volume check is new, and the rule that sold after 10 sessions under +0.5R is gone. They were chosen on 2012 to Nov 2023 only; the last three years were checked after.</li>
          <li>Limits: {SWING.maxPositions} open, {SWING.maxPerSector} a sector, never added to. Breakers: {SWING.lossesToPause} losses in a row pause a week; {SWING.ddHalvePct}% under the peak halves the risk; {SWING.ddPaperPct}% means a month of paper; {SWING.ddStopPct}% stops it for a review.</li>
          <li>Judge after 50 live trades: the expectancy has to beat what the money earns in the long-term book.</li>
        </ul>
      </Card>
    </div>
  );
}
