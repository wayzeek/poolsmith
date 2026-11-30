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

/** Chainlink is only drawn when it disagrees with the pool by more than this; closer, the two would sit on one line. */
const SHOW_ORACLE_GAP = 0.005;
/**
 * Another strategy's range with less than this share of the deepest one draws about a row and a half of dots at this
 * chart's height, too thin to be worth stretching the axis for. This strategy's own ranges always set it.
 */
const MIN_SHARE_FOR_AXIS = 0.05;

/**
 * The one pool's liquidity by price, in the app's dot language: each column is the liquidity every strategy has at
 * that price, this strategy's share in blue on top of the others' in grey. A single line marks the pool's price.
 */
export function PoolDepth({ view, views, pool, oracle, width }: { view: StrategyView; views: StrategyView[]; pool: number | null; oracle: number; width: number }) {
  const all = views.flatMap(rangesOf);
  const finite = all.filter((r) => Number.isFinite(r.hi));
  const price = pool ?? oracle;
  const showOracle = pool !== null && Math.abs(oracle - pool) / pool > SHOW_ORACLE_GAP;
  const marks = showOracle ? [price, oracle] : [price];
  // Fit the axis to ranges deep enough to see, plus all of this strategy's. The floor covers every price, so it adds
  // depth everywhere but never sets the axis.
  const deepest = Math.max(0, ...finite.map((r) => r.L));
  const shown = finite.filter((r) => r.id === view.id || r.L >= deepest * MIN_SHARE_FOR_AXIS);
  const lo0 = Math.min(...marks, ...shown.map((r) => r.lo));
  const hi0 = Math.max(...marks, ...shown.map((r) => r.hi));
  const pad = (hi0 - lo0) * 0.15 || price * 0.05;
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const H = 262;
  const top = 26;
  const bottom = 60;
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
      dots.push(<circle key={`${c}-${k}`} cx={c * PITCH + PITCH / 2} cy={top + (rows - 1 - k) * PITCH + PITCH / 2} r={1.6} fill={mine ? "var(--accent)" : "var(--ink)"} fillOpacity={mine ? 1 : 0.4} />);
    }
  }
  const px = xOf(price);
  const ox = xOf(oracle);
  const foot = top + rows * PITCH;
  const anchor = (x: number) => (x < width * 0.2 ? "start" : x > width * 0.8 ? "end" : "middle");
  return (
    <figure className="depth">
      <figcaption className="depthcap">Liquidity by price <span className="muted">· taller means more</span></figcaption>
      <svg className="dots" width="100%" viewBox={`0 0 ${width} ${H}`} style={{ maxWidth: width }} role="img" aria-label={`Liquidity in the Poolsmith pool by price, from ${usdp(lo)} to ${usdp(hi)}; ${pool !== null ? `the pool trades at ${usdp(pool)} and Chainlink reads ${usdp(oracle)}` : `Chainlink reads ${usdp(oracle)}`}`}>
        {dots}
        {/* the pool's price: one thin line over the dots, labelled at the top */}
        <line x1={px} x2={px} y1={top - 6} y2={foot} stroke="var(--ink)" strokeWidth={1} />
        <text x={px} y={14} fontSize={12} textAnchor={anchor(px)} fill="var(--ink)" className="nn">{`${pool !== null ? "Price" : "Chainlink"} ${usdp(price)}`}</text>
        {/* Chainlink only when it has drifted from the pool enough to matter */}
        {showOracle ? (
          <>
            <line x1={ox} x2={ox} y1={top - 6} y2={foot} stroke="var(--ink)" strokeWidth={1} strokeDasharray="2 3" />
            <text x={ox} y={foot + 14} fontSize={12} textAnchor={anchor(ox)} fill="var(--muted)" className="nn">{`Chainlink ${usdp(oracle)}`}</text>
          </>
        ) : null}
        {/* the price axis: its two ends, which are the chart's real edges */}
        <line x1={0} x2={width} y1={foot + 22} y2={foot + 22} stroke="var(--line)" />
        <text x={0} y={foot + 38} fontSize={12} textAnchor="start" fill="var(--muted)" className="nn">{usdp(lo)}</text>
        <text x={width} y={foot + 38} fontSize={12} textAnchor="end" fill="var(--muted)" className="nn">{usdp(hi)}</text>
      </svg>
      <div className="depthkey">
        <span><i className="kdot" style={{ background: "var(--accent)" }} />{view.name}</span>
        <span><i className="kdot" style={{ background: "var(--ink)", opacity: 0.4 }} />Other strategies</span>
        <span><i className="kline" />{pool !== null ? "Pool price" : "Chainlink price"}</span>
      </div>
    </figure>
  );
}
