"use client";

import type { ReactNode } from "react";
import { usd } from "@/lib/copy";
import { PITCH } from "@/lib/dots";
import { tickToUsd } from "@/lib/moves";
import type { StrategyView } from "@/lib/stats";

type Range = { lo: number; hi: number; L: number; id: number };

/** A strategy's three positions as price ranges with their liquidity; the floor covers every price. */
function rangesOf(v: StrategyView): Range[] {
  const s = v.strategy;
  const r = (a: number, b: number, L: bigint): Range => {
    const p1 = tickToUsd(a);
    const p2 = tickToUsd(b);
    return { lo: Math.min(p1, p2), hi: Math.max(p1, p2), L: Number(L), id: v.id };
  };
  const out: Range[] = [];
  if (s.baseLiquidity > 0n) out.push(r(s.baseLower, s.baseUpper, s.baseLiquidity));
  if (s.limitLiquidity > 0n) out.push(r(s.limitLower, s.limitUpper, s.limitLiquidity));
  if (s.floorLiquidity > 0n) out.push({ lo: 0, hi: Infinity, L: Number(s.floorLiquidity), id: v.id });
  return out;
}

const usdp = (n: number) => usd(n, 0);

/**
 * The one pool's depth by price, in the app's dot language: each column is the liquidity every strategy has at that
 * price, this strategy's share in blue on top of the others' in ink. The pool's price is the dotted line, Chainlink's
 * the ring at the foot.
 */
export function PoolDepth({ view, views, pool, oracle, width }: { view: StrategyView; views: StrategyView[]; pool: number | null; oracle: number; width: number }) {
  const all = views.flatMap(rangesOf);
  const finite = all.filter((r) => Number.isFinite(r.hi));
  const marks = pool !== null ? [pool, oracle] : [oracle];
  const lo0 = Math.min(...marks, ...finite.map((r) => r.lo));
  const hi0 = Math.max(...marks, ...finite.map((r) => r.hi));
  const pad = (hi0 - lo0) * 0.2 || oracle * 0.05;
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const H = 292;
  const top = 26;
  const bottom = 86;
  const cols = Math.floor(width / PITCH);
  const rows = Math.floor((H - bottom - top) / PITCH);
  const priceAt = (c: number) => lo + ((c + 0.5) / cols) * (hi - lo);
  const colOf = (p: number) => Math.max(0, Math.min(cols - 1, Math.round(((p - lo) / (hi - lo)) * cols - 0.5)));
  const xOf = (p: number) => colOf(p) * PITCH + PITCH / 2;
  const depth = (p: number, mine: boolean | null) => all.filter((r) => (mine === null || (r.id === view.id) === mine) && p >= r.lo && p < r.hi).reduce((n, r) => n + r.L, 0);
  const totals = Array.from({ length: cols }, (_, c) => depth(priceAt(c), null));
  const maxL = Math.max(...totals) || 1;
  const rowsFor = (L: number) => Math.round((L / maxL) * rows);
  const dots: ReactNode[] = [];
  for (let c = 0; c < cols; c++) {
    const others = rowsFor(depth(priceAt(c), false));
    const total = rowsFor(totals[c]);
    for (let k = 0; k < total; k++) {
      const mine = k >= others;
      dots.push(<circle key={`${c}-${k}`} cx={c * PITCH + PITCH / 2} cy={top + (rows - 1 - k) * PITCH + PITCH / 2} r={mine ? 1.7 : 1.1} fill={mine ? "var(--accent)" : "var(--ink)"} fillOpacity={mine ? 1 : 0.35} />);
    }
  }
  const px = pool !== null ? xOf(pool) : null;
  const ox = xOf(oracle);
  const foot = top + rows * PITCH;
  const anchor = (x: number) => (x < width * 0.2 ? "start" : x > width * 0.8 ? "end" : "middle");
  return (
    <svg className="dots" width="100%" viewBox={`0 0 ${width} ${H}`} style={{ maxWidth: width }} role="img" aria-label={`Liquidity in the Poolsmith pool by price, from ${usdp(lo0)} to ${usdp(hi0)}; ${pool !== null ? `the pool trades at ${usdp(pool)} and ` : ""}Chainlink reads ${usdp(oracle)}`}>
      {dots}
      {/* the pool's price: a line of filled dots, labelled at the top */}
      {px !== null && pool !== null ? (
        <>
          {Array.from({ length: rows + 1 }, (_, k) => <circle key={`p${k}`} cx={px} cy={top - PITCH / 2 + k * PITCH} r={1} fill="var(--ink)" />)}
          <text x={px} y={14} fontSize={12} textAnchor={anchor(px)} fill="var(--ink)" className="nn">{`Pool ${usdp(pool)}`}</text>
        </>
      ) : null}
      {/* Chainlink's price: a line of rings, labelled at the foot, so the two never read as one */}
      {Array.from({ length: Math.ceil((rows + 1) / 2) }, (_, k) => <circle key={`o${k}`} cx={ox} cy={top - PITCH / 2 + k * 2 * PITCH} r={1.8} fill="none" stroke="var(--ink)" strokeWidth={0.8} />)}
      <text x={ox} y={foot + 20} fontSize={12} textAnchor={anchor(ox)} fill="var(--ink)" className="nn">{`Chainlink ${usdp(oracle)}`}</text>
      {/* the price axis, in its own row under the markers' labels */}
      <line x1={0} x2={width} y1={foot + 32} y2={foot + 32} stroke="var(--line)" />
      {[lo0, (lo0 + hi0) / 2, hi0].map((v, i) => (
        <text key={i} x={i === 0 ? 0 : i === 2 ? width : xOf(v)} y={foot + 48} fontSize={12} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fill="var(--muted)" className="nn">{usdp(v)}</text>
      ))}
      {/* a small key, on its own row so it never sits over the dots */}
      <g fontSize={12} fill="var(--muted)">
        <circle cx={4} cy={H - 10} r={2.4} fill="var(--accent)" />
        <text x={12} y={H - 6} fill="var(--ink)">{view.name}</text>
        <circle cx={width * 0.3 + 4} cy={H - 10} r={1.8} fill="var(--ink)" fillOpacity={0.35} />
        <text x={width * 0.3 + 12} y={H - 6}>Other strategies</text>
        <circle cx={width * 0.68 + 4} cy={H - 10} r={1.2} fill="var(--ink)" />
        <circle cx={width * 0.68 + 4} cy={H - 4} r={1.2} fill="var(--ink)" />
        <text x={width * 0.68 + 12} y={H - 6}>Pool</text>
        <circle cx={width * 0.84 + 4} cy={H - 9} r={2.2} fill="none" stroke="var(--ink)" strokeWidth={0.8} />
        <text x={width * 0.84 + 12} y={H - 6}>Chainlink</text>
      </g>
    </svg>
  );
}
