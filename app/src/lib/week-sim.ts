/**
 * Replays the rules of a strategy over a price path, the way the vault applies them, and reports what they would have
 * done: when the strategy would have moved back to the price, how much of the time the price stayed inside its band
 * (where it earns fees), and the longest stretch outside it.
 *
 * It follows PoolsmithVault._rulesAllow: a move needs the cooldown to have passed since the last move, fewer
 * than `maxRebalancesPerDay` moves in the last 24 hours (the forge itself counts as the first), and the price at least
 * `trigger` ticks from the band's centre. The band is `halfWidth` ticks either side of the centre, which is the price
 * (in ticks, rounded to the tick spacing) at the last move. A keeper is assumed to move it at the first sample where the
 * rules allow. The path is sampled, so a move can be later than a keeper watching every block would have made it.
 *
 * Prices are ETH in dollars, so a tick here is the vault's tick up to a constant: drift and width match, the rounding to
 * the tick spacing can differ by one spacing (0.02%). The vault's poke also needs the pool price to sit near the oracle's
 * (_insideBand); that is not modelled. The path is hourly, so a stretch outside the band counts in whole hours.
 *
 * It uses the price path only. It says nothing about fees earned or about what the price move does to the tokens held.
 */
import { TICK_SPACING } from "./rules.ts";

const LN_TICK = Math.log(1.0001);
const DAY = 86_400;

export type PathRules = { halfWidth: number; trigger: number; cooldown: number; maxRebalancesPerDay: number };

export type Move = { index: number; time: number };

export type WeekResult = {
  /** When the strategy would have moved back to the price (the forge at the start is not counted). */
  moves: Move[];
  /** Share of samples, 0 to 1, where the price sat inside the band in force at that moment. */
  insideShare: number;
  /** The longest run of samples outside the band, in seconds (consecutive samples times the sample spacing). */
  longestOutside: number;
  /** The band in force at each sample, in tick units of the input prices, for drawing. */
  bandLower: number[];
  bandUpper: number[];
  /** Each sample's price in ticks. */
  ticks: number[];
};

export const tickOf = (price: number) => Math.log(price) / LN_TICK;
export const priceOfTick = (tick: number) => Math.pow(1.0001, tick);

export function simulateWeek(prices: number[], times: number[], rules: PathRules): WeekResult {
  const n = Math.min(prices.length, times.length);
  const ticks = prices.slice(0, n).map(tickOf);
  const bandLower: number[] = [];
  const bandUpper: number[] = [];
  const moves: Move[] = [];
  if (n === 0) return { moves, insideShare: 0, longestOutside: 0, bandLower, bandUpper, ticks };

  const snap = (t: number) => Math.floor(t / TICK_SPACING) * TICK_SPACING;
  let centre = snap(ticks[0]);
  let last = times[0];
  // The vault's ring: `max` slots of recent move times, oldest overwritten first; the forge filled the first.
  const ring: (number | null)[] = Array(Math.max(1, rules.maxRebalancesPerDay)).fill(null);
  let cursor = 0;
  const record = (t: number) => {
    last = t;
    ring[cursor] = t;
    cursor = (cursor + 1) % ring.length;
  };
  record(times[0]);

  let inside = 0;
  let run = 0;
  let longest = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const t = times[i];
      const oldest = ring[cursor];
      const allowed = t >= last + rules.cooldown && !(oldest !== null && t < oldest + DAY) && Math.abs(ticks[i] - centre) >= rules.trigger;
      if (allowed) {
        moves.push({ index: i, time: t });
        centre = snap(ticks[i]);
        record(t);
      }
    }
    bandLower.push(centre - rules.halfWidth);
    bandUpper.push(centre + rules.halfWidth);
    // inside is judged against the band in force before this sample's move, so a move back to the price counts as the
    // price having been out for that sample, unless it never left
    const prevLower = i === 0 ? centre - rules.halfWidth : bandLower[i - 1];
    const prevUpper = i === 0 ? centre + rules.halfWidth : bandUpper[i - 1];
    const isIn = ticks[i] >= prevLower && ticks[i] <= prevUpper;
    if (isIn) {
      inside++;
      run = 0;
    } else {
      run++;
      longest = Math.max(longest, run);
    }
  }
  const spacing = n > 1 ? (times[n - 1] - times[0]) / (n - 1) : 0;
  return { moves, insideShare: inside / n, longestOutside: longest * spacing, bandLower, bandUpper, ticks };
}
