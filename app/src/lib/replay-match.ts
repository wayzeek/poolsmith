import type { ConfigData } from "./types.ts";
import type { ReplayData, ReplaySettings } from "./replay.ts";

/** What a replayed week says about one strategy, in the shape the pages draw. */
/** One replayed week of a run: what ETH did, what the money did, and the result against holding. */
export type ReplayWeek = { start: number; ethMovePct: number; changePct: number; resultPct: number };

export type ReplaySummary = {
  /** Per-week figures when the replay is a multi-week run (empty for a single week). */
  weeks: ReplayWeek[];
  name: string;
  /** Result vs holding at the end of the week, after fees, as a percentage. */
  resultPct: number;
  /** What the example money ended at against what it started at, in percent: the plain change, before comparing with holding. */
  changePct: number;
  /** Strategy fees earned in the week, in dollars (scaled to the replay's own size). */
  fees: number;
  rebalances: number;
  /** Value and holding series, raw USDC units, one per replayed hour. */
  value: number[];
  hold: number[];
  times: number[];
  /** ETH/USD at the start and the end of the week. */
  startPrice: number;
  endPrice: number;
};

const sameConfig = (a: ConfigData, b: Omit<ConfigData, "keeperShareE6"> & { keeperShareE6?: number }) =>
  a.halfWidth === b.halfWidth &&
  a.trigger === b.trigger &&
  a.cooldown === b.cooldown &&
  a.maxRebalancesPerDay === b.maxRebalancesPerDay &&
  a.floorShareE6 === b.floorShareE6 &&
  a.keeperShareE6 === (b.keeperShareE6 ?? 0) &&
  a.royaltyE6 === b.royaltyE6;

/**
 * The replay result for a strategy whose rules are exactly those that were replayed, or null. Matching is by the rules
 * themselves, not by name, so a strategy that merely shares a name with a demo strategy gets no replay figures.
 */
export function replayFor(config: ConfigData, data: ReplayData, settings: ReplaySettings | null): ReplaySummary | null {
  if (!settings) return null;
  const set = settings.strategies.find((s) => sameConfig(config, s));
  if (!set) return null;
  const r = data.strategies.find((s) => s.name === set.name)?.result;
  if (!r || r.exitHold <= 0) return null;
  const run = data.summary?.strategies[set.name];
  const weeks: ReplayWeek[] = run
    ? run.weeks.map((w, i) => ({
        start: data.summary!.weekStarts[i],
        ethMovePct: (data.summary!.ethPrice[i + 1] / data.summary!.ethPrice[i] - 1) * 100,
        changePct: w.moneyChangePct,
        resultPct: w.vsHoldingPct,
      }))
    : [];
  return {
    weeks,
    name: set.name,
    resultPct: run ? run.total.vsHoldingPct : (r.exitGross / r.exitHold - 1) * 100,
    changePct: run ? run.total.moneyChangePct : (r.value[r.value.length - 1] / r.value[0] - 1) * 100,
    fees: run ? run.total.fees : (r.strategyFees ?? 0) / 1e6,
    rebalances: r.rebalances,
    value: r.value,
    hold: r.hold,
    times: data.times,
    startPrice: data.oracle[0] / 1e8,
    endPrice: data.oracle[data.oracle.length - 1] / 1e8,
  };
}
