// The trader's arithmetic, free of chain access so it can be tested on its own. Prices and sqrt prices are on the
// same scales as align-math.ts.
import { isqrt, sqrtFromPriceX96 } from "./align-math.ts";

const ONE_E9 = 1_000_000_000n;

/**
 * How far from the oracle a replayed trade may ever take the pool, in billionths (the unit of a side's move): 5%. Each trade follows mainnet's
 * own move, which is usually a few basis points, but a large mainnet swap scaled into our thinner liquidity, or a
 * run of trades the aligner has not yet pulled back, could otherwise walk the price far from Chainlink. 5% is the
 * wide limit chosen for the fork measurement of the 26 October replay day, kept as the backstop.
 */
export const BACKSTOP_E9 = 50_000_000n;

/**
 * The price limit for one replayed trade: the pool's sqrt price moved by `moveE9`, the side's own move on mainnet
 * (replay-feed.ts), down when selling ETH and up when buying, so each trade moves our price as far as it moved
 * mainnet's, as sim/ReplayWeek.t.sol stops each swap at mainnet's post-swap price. The limit is clamped to the
 * backstop around the oracle price. Null when the pool is already at or past the backstop on the trade's side (the
 * PoolManager would refuse the limit), when mainnet's price did not move, or when the oracle has no price. The
 * trader filters zero moves out before calling it, so it can log them separately from a backstop refusal.
 */
export function followLimit(poolSqrtX96: bigint, oraclePriceX96: bigint, moveE9: bigint, sellEth: boolean): bigint | null {
  if (oraclePriceX96 === 0n || moveE9 <= 0n) return null;
  if (sellEth) {
    const backstop = sqrtFromPriceX96((oraclePriceX96 * (ONE_E9 - BACKSTOP_E9)) / ONE_E9);
    if (poolSqrtX96 <= backstop) return null;
    const target = moveE9 >= ONE_E9 ? 0n : isqrt((poolSqrtX96 * poolSqrtX96 * (ONE_E9 - moveE9)) / ONE_E9);
    return target > backstop ? target : backstop;
  }
  const backstop = sqrtFromPriceX96((oraclePriceX96 * (ONE_E9 + BACKSTOP_E9)) / ONE_E9);
  if (poolSqrtX96 >= backstop) return null;
  const target = isqrt((poolSqrtX96 * poolSqrtX96 * (ONE_E9 + moveE9)) / ONE_E9);
  if (target <= poolSqrtX96) return null;
  return target < backstop ? target : backstop;
}
