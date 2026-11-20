"use client";

import { useEffect, useRef, useState } from "react";
import { fmtPct } from "@/lib/format";
import { tickToUsd } from "@/lib/record";
import { ticksToPct } from "@/lib/rules";

type Props = {
  /** Half-width of the base position, in ticks either side of the range centre. */
  half: number;
  /** How far the oracle price may drift from the centre, in ticks, before a rebalance is allowed. */
  trigger: number;
  /** Tick at the range centre. Without it the edges are labelled as percentages only. */
  centerTick?: number | null;
  /** The limit position as absolute ticks, when the vault has placed one. Needs `centerTick`. */
  limit?: { lower: number; upper: number } | null;
  /** The oracle price as a tick. It is marked below the axis, with its label on the lowest row. */
  oracleTick?: number | null;
  label: string;
};

const usd = (tick: number) => "$" + Math.round(tickToUsd(tick)).toLocaleString("en-US");
const pct = (ticks: number) => {
  const v = (Math.pow(1.0001, ticks) - 1) * 100;
  return (v > 0 ? "+" : "−") + fmtPct(Math.abs(v)) + "%";
};

/**
 * The three positions of a strategy on one price axis: the floor across every price, the base position around the
 * range centre and, once the vault has placed one, the limit position. Ticks mark where the re-centre trigger sits.
 */
export function RangeDiagram({ half, trigger, centerTick = null, limit = null, oracleTick = null, label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    setWidth(Math.max(240, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const hasPrice = centerTick !== null;
  const lim =
    limit && hasPrice ? { lo: limit.lower - centerTick, hi: limit.upper - centerTick } : null;
  const oracleOff = oracleTick !== null && hasPrice ? oracleTick - centerTick : null;
  const reach = Math.max(half, trigger, lim ? Math.max(Math.abs(lim.lo), Math.abs(lim.hi)) : 0, oracleOff !== null ? Math.abs(oracleOff) : 0);
  const span = reach * 1.3;
  const pad = 4;
  const w = width - pad * 2;
  const x = (off: number) => pad + ((off + span) / (2 * span)) * w;
  const clampText = (px: number) => Math.min(width - 26, Math.max(26, px));

  const laneH = 12;
  const lanes = lim ? 3 : 2;
  const lane = (i: number) => 4 + i * 16;
  const axisY = lane(lanes) + 4;
  const pctRow = axisY + 30;
  const trigRow = pctRow + 18;
  const oracleRow = trigRow + 18;
  const height = (oracleOff !== null ? oracleRow : trigRow) + 6;
  const cx = x(0);
  // When two labels would collide, one is centred, or the pair flanks the centre instead of sitting on their ticks.
  const edgesClose = x(half) - x(-half) < 110;
  const triggersClose = x(trigger) - x(-trigger) < 130;
  const edgeAnchor = (o: number) => (!edgesClose ? "middle" : o < 0 ? "end" : "start");
  const edgeX = (o: number) => (edgesClose ? Math.min(width - 50, Math.max(50, x(o))) : clampText(x(o)));

  return (
    <div className="range" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label}>
        <line x1={cx} x2={cx} y1={lane(0) - 2} y2={axisY} className="range-centre" />
        <rect x={pad} y={lane(0)} width={w} height={laneH} className="range-band range-floor" />
        <rect x={x(-half)} y={lane(1)} width={x(half) - x(-half)} height={laneH} className="range-band range-base" />
        {lim && <rect x={x(lim.lo)} y={lane(2)} width={Math.max(2, x(lim.hi) - x(lim.lo))} height={laneH} className="range-band range-limit" />}
        {[-trigger, trigger].map((o) => (
          <line key={o} x1={x(o)} x2={x(o)} y1={lane(0)} y2={axisY} className="range-guide" />
        ))}
        <line x1={pad} x2={pad + w} y1={axisY} y2={axisY} className="range-axis" />
        {[-trigger, trigger].map((o) => (
          <line key={`t${o}`} x1={x(o)} x2={x(o)} y1={axisY - 5} y2={axisY + 5} className="range-tick" />
        ))}
        {[-half, half].map((o) => (
          <g key={`e${o}`}>
            <text x={edgeX(o)} y={axisY + 18} textAnchor={edgeAnchor(o)} className="strong">
              {hasPrice ? usd(centerTick + o) : pct(o)}
            </text>
            {hasPrice && (
              <text x={edgeX(o)} y={pctRow} textAnchor={edgeAnchor(o)}>
                {pct(o)}
              </text>
            )}
          </g>
        ))}
        {triggersClose ? (
          <text x={clampText(cx)} y={trigRow} textAnchor="middle">
            Re-centres at ±{fmtPct(ticksToPct(trigger))}%
          </text>
        ) : (
          [-trigger, trigger].map((o) => (
            <text key={`l${o}`} x={clampText(x(o))} y={trigRow} textAnchor="middle">
              {trigger === half ? "Re-centres here" : "Re-centre trigger"}
            </text>
          ))
        )}
        {oracleOff !== null && (
          <g>
            <path d={`M${x(oracleOff) - 5} ${axisY + 9} L${x(oracleOff) + 5} ${axisY + 9} L${x(oracleOff)} ${axisY + 1}Z`} fill="var(--ink)" />
            <text
              x={x(oracleOff) < 70 ? pad : x(oracleOff) > width - 70 ? width - pad : x(oracleOff)}
              y={oracleRow}
              textAnchor={x(oracleOff) < 70 ? "start" : x(oracleOff) > width - 70 ? "end" : "middle"}
              className="strong"
            >
              Oracle price {usd(oracleTick!)}
            </text>
          </g>
        )}
      </svg>
      <div className="range-key">
        <span>
          <i style={{ background: "var(--straw)" }} />
          Floor, every price
        </span>
        <span>
          <i style={{ background: "var(--bronze)" }} />
          Base, the active range
        </span>
        {lim && (
          <span>
            <i style={{ background: "var(--blue)" }} />
            Limit, one leftover token
          </span>
        )}
      </div>
    </div>
  );
}
