import type { ReplaySummary } from "./replay-match.ts";
import type { StrategyView } from "./stats.ts";

/**
 * The result a list shows for a strategy: its own on-chain record once it has a week of one, otherwise the replayed
 * week when its rules were replayed, otherwise nothing. `source` says which, so the page can label it honestly.
 */
export type ShownResult = { pct: number; source: "live" | "replay" } | null;

export function shownResult(view: StrategyView, replay: ReplaySummary | null): ShownResult {
  if (view.weeks >= 1 && view.resultPct !== null) return { pct: view.resultPct, source: "live" };
  if (replay) return { pct: replay.resultPct, source: "replay" };
  return null;
}

/** The sparkline's shared vertical range, so rows in one table compare: a $1,000 example, floor and ceiling. */
export function sparkDomain(replays: (ReplaySummary | null)[]): [number, number] {
  const all: number[] = [];
  for (const r of replays) {
    if (!r) continue;
    const k = 1000 / r.value[0];
    all.push(...r.value.map((v) => v * k), ...r.hold.map((v) => v * k));
  }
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
