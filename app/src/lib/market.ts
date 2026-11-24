/**
 * How a strategy did against the others in the weeks ETH fell. In a falling week every concentrated strategy tends to
 * trail holding, because it buys ETH all the way down, so the fair question is which one lost its depositors the least.
 */
import type { RunSummary } from "./replay.ts";

export type FallingWeek = {
  /** Unix seconds at the start of the week. */
  start: number;
  /** ETH's move over the week, in percent (negative). */
  ethPct: number;
  /** This strategy's place among the replayed strategies by result against holding, 1 being the least behind. */
  rank: number;
  of: number;
};

/** The weeks of a run in which ETH fell and every replayed strategy trailed holding, with this strategy's place in each. */
export function fallingWeeks(run: RunSummary, name: string): FallingWeek[] {
  const all = Object.entries(run.strategies);
  const mine = run.strategies[name];
  if (!mine || all.length < 2) return [];
  const out: FallingWeek[] = [];
  mine.weeks.forEach((w, i) => {
    const ethPct = (run.ethPrice[i + 1] / run.ethPrice[i] - 1) * 100;
    if (!(ethPct < 0)) return;
    const results = all.map(([, s]) => s.weeks[i]?.vsHoldingPct);
    if (results.some((r) => r === undefined || !(r < 0))) return;
    const rank = 1 + results.filter((r) => (r as number) > w.vsHoldingPct).length;
    out.push({ start: run.weekStarts[i], ethPct, rank, of: all.length });
  });
  return out;
}

const ORDINAL = ["", "1st", "2nd", "3rd"];
const ordinal = (n: number) => ORDINAL[n] ?? `${n}th`;

/** "ETH fell 4.5% and all 3 backtested strategies trailed holding. This one trailed the least." */
export function fallingWeekText(w: FallingWeek): string {
  const place = w.rank === 1 ? "This one trailed the least." : w.rank === w.of ? "This one trailed the most." : `This one came ${ordinal(w.rank)}.`;
  return `ETH fell ${(-w.ethPct).toFixed(1)}% and all ${w.of} backtested strategies trailed holding. ${place}`;
}
