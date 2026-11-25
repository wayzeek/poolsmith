import type { ReplaySummary } from "./replay-match.ts";

/**
 * The sparkline's shared vertical range, so rows in one table compare: every row's record lines for $1,000 put in at
 * launch, floor and ceiling. A row without a record adds nothing.
 */
export function sparkDomain(series: ({ strat: number[]; hold: number[] } | null)[]): [number, number] {
  const all: number[] = [];
  for (const s of series) if (s) all.push(...s.strat, ...s.hold);
  if (all.length === 0) return [900, 1100];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = (hi - lo) * 0.08 || 1;
  return [lo - pad, hi + pad];
}

/** Replay series as the $1,000 example: strategy, holding and what was put in. */
export function exampleSeries(r: ReplaySummary, putIn = 1000) {
  const k = putIn / r.hold[0];
  return { strat: r.value.map((v) => v * k), hold: r.hold.map((v) => v * k), putIn };
}
