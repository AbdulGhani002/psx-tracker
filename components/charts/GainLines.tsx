"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// Two gains in rupees over time, the shares' and the index's, around a zero
// line. Hover, touch or the arrow keys read a day.

type Point = { date: string; shares: number; index: number };
const SHARES = "#26a69a", INDEX = "#d97706";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const signed = (v: number) => `${v < 0 ? "−" : "+"}Rs ${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const short = (v: number) => (v === 0 ? "0" : `${v < 0 ? "−" : "+"}${Math.abs(v) >= 1e6 ? `${+(Math.abs(v) / 1e6).toFixed(2)}M` : `${+(Math.abs(v) / 1e3).toFixed(1)}K`}`);
const dayText = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

function ticksOf(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 5 || 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
}

export function GainLines({ points, height = 280 }: { points: Point[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(260, Math.floor(el.getBoundingClientRect().width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const wide = w >= 560;
  const pad = { l: 48, r: wide ? 96 : 10, t: 10, b: 24 };
  const g = useMemo(() => {
    const all = points.flatMap((p) => [p.shares, p.index, 0]);
    const span = Math.max(...all) - Math.min(...all) || 1;
    const lo = Math.min(...all) - span * 0.05, hi = Math.max(...all) + span * 0.05;
    const plotW = w - pad.l - pad.r, plotH = height - pad.t - pad.b;
    const x = (i: number) => pad.l + (i / Math.max(1, points.length - 1)) * plotW;
    const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * plotH;
    const path = (k: "shares" | "index") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
    const starts = points.map((p, i) => (i > 0 && p.date.slice(0, 7) !== points[i - 1].date.slice(0, 7) ? i : -1)).filter((i) => i > 0);
    const every = Math.max(1, Math.ceil(starts.length / Math.max(1, Math.floor(plotW / 64))));
    return { x, y, plotW, plotH, shares: path("shares"), index: path("index"), ticks: ticksOf(lo, hi), months: starts.filter((_, k) => k % every === 0) };
  }, [points, w, height, pad.l, pad.r, pad.t, pad.b]);

  if (points.length < 2) return <div className="text-[12px] text-muted">Two closes are needed to draw a line.</div>;
  const last = points[points.length - 1];
  const p = at != null ? points[at] : null;
  const move = (px: number) => setAt(Math.max(0, Math.min(points.length - 1, Math.round(((px - pad.l) / g.plotW) * (points.length - 1)))));
  // The names ride the line ends while the ends are apart; the legend has
  // them either way.
  const named = wide && Math.abs(g.y(last.shares) - g.y(last.index)) >= 30;
  const Key = ({ color }: { color: string }) => <span className="inline-block w-3.5 rounded-full" style={{ height: 2, background: color }} />;

  return (
    <div ref={ref} className="relative">
      <div className="flex gap-4 mb-2 text-[11.5px] text-muted">
        <span className="inline-flex items-center gap-1.5"><Key color={SHARES} /> Your shares</span>
        <span className="inline-flex items-center gap-1.5"><Key color={INDEX} /> Same money in the KSE-100</span>
      </div>
      <svg
        width={w}
        height={height}
        style={{ display: "block", maxWidth: "100%", touchAction: "pan-y" }}
        tabIndex={0}
        role="img"
        aria-label={`Gain in rupees from ${dayText(points[0].date)} to ${dayText(last.date)}: your shares ${signed(last.shares)}, the same money in the KSE-100 ${signed(last.index)}. The months are in the table below.`}
        onPointerMove={(e) => move(e.clientX - e.currentTarget.getBoundingClientRect().left)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
          if (!by) return;
          e.preventDefault();
          setAt((i) => Math.max(0, Math.min(points.length - 1, (i ?? points.length - 1) + by * (e.shiftKey ? 20 : 1))));
        }}
      >
        {g.ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + g.plotW} y1={g.y(t)} y2={g.y(t)} stroke={t === 0 ? "var(--faint)" : "var(--rule)"} />
            <text x={pad.l - 8} y={g.y(t) + 3.5} textAnchor="end" fontSize="10.5" fill="var(--muted)" style={{ fontVariantNumeric: "tabular-nums" }}>{short(t)}</text>
          </g>
        ))}
        {g.months.map((i) => (
          <text key={i} x={g.x(i)} y={height - 7} textAnchor="middle" fontSize="10.5" fill="var(--muted)">
            {MONTHS[Number(points[i].date.slice(5, 7)) - 1]}
            {points[i].date.slice(5, 7) === "01" ? ` ${points[i].date.slice(2, 4)}` : ""}
          </text>
        ))}
        <path d={g.index} fill="none" stroke={INDEX} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <path d={g.shares} fill="none" stroke={SHARES} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {(["index", "shares"] as const).map((k) => (
          <g key={k}>
            <circle cx={g.x(points.length - 1)} cy={g.y(last[k])} r="4" fill={k === "shares" ? SHARES : INDEX} stroke="var(--surface)" strokeWidth="2" />
            {named && (
              <text x={g.x(points.length - 1) + 10} y={g.y(last[k]) - 2} fontSize="11" fill="var(--ink)" fontWeight="600">
                {short(last[k])}
                <tspan x={g.x(points.length - 1) + 10} dy="13" fontWeight="400" fill="var(--muted)">{k === "shares" ? "Your shares" : "KSE-100"}</tspan>
              </text>
            )}
          </g>
        ))}
        {p && at != null && (
          <g pointerEvents="none">
            <line x1={g.x(at)} x2={g.x(at)} y1={pad.t} y2={pad.t + g.plotH} stroke="var(--rule-strong)" />
            <circle cx={g.x(at)} cy={g.y(p.index)} r="4" fill={INDEX} stroke="var(--surface)" strokeWidth="2" />
            <circle cx={g.x(at)} cy={g.y(p.shares)} r="4" fill={SHARES} stroke="var(--surface)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {p && at != null && (
        <div className="absolute pointer-events-none card px-3 py-2 text-[12px]" style={{ left: g.x(at) > w / 2 ? Math.max(0, g.x(at) - 202) : g.x(at) + 12, top: 30, width: 190 }}>
          <div className="text-muted mb-1">{dayText(p.date)}</div>
          <div className="flex items-center gap-2"><Key color={SHARES} /><span className="font-semibold mono-num">{signed(p.shares)}</span><span className="text-muted">shares</span></div>
          <div className="flex items-center gap-2"><Key color={INDEX} /><span className="font-semibold mono-num">{signed(p.index)}</span><span className="text-muted">KSE-100</span></div>
          <div className="mt-1 text-muted">{p.shares >= p.index ? "Ahead by" : "Behind by"} <span className="mono-num">Rs {Math.abs(Math.round(p.shares - p.index)).toLocaleString("en-US")}</span></div>
        </div>
      )}
    </div>
  );
}
