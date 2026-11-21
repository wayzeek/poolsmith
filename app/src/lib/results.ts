import type { ReplaySummary } from "./replay-match.ts";
import type { StrategyView } from "./stats.ts";

/**
 * The result a list shows for a strategy: its own on-chain record once it has a week of one, otherwise the replayed
 * week when its rules were replayed, otherwise nothing. `source` says which, so the page can label it honestly.
 */
export type ShownResult = { pct: number; source: "live" | "replay" } | null;

/**
 * One source per row, so a row never mixes a live figure with a replayed one: live when the strategy has a week of record
 * and both its figures are known, otherwise the replayed week when its rules were replayed, otherwise whatever the open
 * positions show.
 */
function sourceOf(view: StrategyView, replay: ReplaySummary | null): "live" | "replay" {
  if (view.weeks >= 1 && view.resultPct !== null && view.changePct !== null) return "live";
  return replay ? "replay" : "live";
}

export function shownResult(view: StrategyView, replay: ReplaySummary | null): ShownResult {
  if (sourceOf(view, replay) === "replay") return { pct: (replay as ReplaySummary).resultPct, source: "replay" };
  return view.weeks >= 1 && view.resultPct !== null ? { pct: view.resultPct, source: "live" } : null;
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

/** The plain change in the money, net of the creator's cut, from the same source as shownResult. */
export function shownChange(view: StrategyView, replay: ReplaySummary | null): { pct: number; source: "live" | "replay" } | null {
  if (sourceOf(view, replay) === "replay") return { pct: (replay as ReplaySummary).changePct, source: "replay" };
  return view.changePct !== null ? { pct: view.changePct, source: "live" } : null;
}

/**
 * How a table's rows source their figures: whether any or all are backtests, and how many weeks the backtest ran. A table
 * says it once under itself, and marks single rows only when backtests and live records sit side by side.
 */
export function backtestSummary(rows: { view: StrategyView; replay: ReplaySummary | null }[]): { any: boolean; all: boolean; weeks: number } {
  const backtests = rows.filter((r) => shownResult(r.view, r.replay)?.source === "replay");
  return { any: backtests.length > 0, all: backtests.length > 0 && backtests.length === rows.length, weeks: Math.max(0, ...backtests.map((b) => b.replay?.weeks.length ?? 0)) };
}
