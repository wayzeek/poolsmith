"use client";

import { useMemo } from "react";
import { PITCH, lineCells, resample } from "@/lib/dots";
import { priceOfTick, simulateWeek, type PathRules } from "@/lib/week-sim";

const HOURS = 3600;
const hoursText = (seconds: number) => {
  const h = Math.round(seconds / HOURS);
  if (h < 1) return "no time";
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  return `${(h / 24).toFixed(1)} days`;
};

/**
 * "Last week, these rules would have...": the replayed week's ETH price drawn as a dot line, the strategy's band shaded
 * only by dot density, a mark where it would have moved back to the price, and three plain facts. The price path only.
 */
export function WeekPreview({ prices, times, rules, week, width = 380, height = 160 }: { prices: number[]; times: number[]; rules: PathRules; week: string; width?: number; height?: number }) {
  const sim = useMemo(() => simulateWeek(prices, times, rules), [prices, times, rules.halfWidth, rules.trigger, rules.cooldown, rules.maxRebalancesPerDay]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols = Math.floor(width / PITCH);
  const rows = Math.floor(height / PITCH);
  const model = useMemo(() => {
    const px = resample(prices, cols);
    const lo = resample(sim.bandLower.map(priceOfTick), cols);
    const hi = resample(sim.bandUpper.map(priceOfTick), cols);
    const all = [...px, ...lo, ...hi];
    const min = Math.min(...all);
    const max = Math.max(...all);
    const rowOf = (v: number) => Math.max(0, Math.min(rows - 1, Math.round(((max - v) / (max - min || 1)) * (rows - 1))));
    const moveCols = sim.moves.map((m) => Math.round((m.index / (prices.length - 1)) * (cols - 1)));
    return { px: px.map(rowOf), lo: lo.map(rowOf), hi: hi.map(rowOf), moveCols };
  }, [prices, sim, cols, rows]);

  const band: { c: number; r: number }[] = [];
  for (let c = 0; c < cols; c++) for (let r = model.hi[c]; r <= model.lo[c]; r++) band.push({ c, r });
  const n = sim.moves.length;
  return (
    <section aria-label="Last week, these rules would have">
      <h2 style={{ marginBottom: "var(--s2)" }}>Last week, these rules would have…</h2>
      <svg className="dots" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`ETH's price over ${week} with the band these rules keep around it; ${n} moves back to the price`}>
        <g fill="var(--ink)" fillOpacity={0.22}>
          {band.map((d) => (
            <circle key={`${d.c}-${d.r}`} cx={d.c * PITCH + PITCH / 2} cy={d.r * PITCH + PITCH / 2} r={0.7} />
          ))}
        </g>
        <g fill="var(--ink)">
          {lineCells(model.px).map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={1.6} />
          ))}
        </g>
        <g fill="var(--accent)">
          {model.moveCols.map((c, i) => (
            <circle key={i} cx={c * PITCH + PITCH / 2} cy={model.px[c] * PITCH + PITCH / 2} r={4} />
          ))}
        </g>
      </svg>
      <p className="note" style={{ marginTop: "var(--s1)" }}>
        {week}. The shaded dots are the band, the blue marks are moves back to the price.
      </p>
      <div className="rows weekrows" style={{ marginTop: "var(--s2)" }}>
        <p>Moved back to the price {n === 0 ? "no times" : n === 1 ? "once" : `${n} times`}.</p>
        <p>Kept ETH inside the band {Math.round(sim.insideShare * 100)}% of the week.</p>
        <p>{sim.longestOutside > 0 ? `Left ETH outside the band for as long as ${hoursText(sim.longestOutside)} at a stretch.` : "Never left ETH outside the band."}</p>
      </div>
      <p className="note" style={{ marginTop: "var(--s2)" }}>This follows the hourly price path only. It is not an estimate of profit: the fees earned, and what ETH&apos;s move does to your tokens, are not counted.</p>
    </section>
  );
}
