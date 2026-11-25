// The trader's arithmetic, free of chain access so it can be tested on its own. Prices and sqrt prices are on the
// same scales as align-math.ts.
import { sqrtFromPriceX96 } from "./align-math.ts";

const ONE_E6 = 1_000_000n;

/**
 * The price limit for one replayed trade: the sqrt price of the vault's band edge on the side the trade moves the
 * pool, the same edges as `insideBand`. Selling ETH pushes the price down towards (1 - fBuy) Q, buying ETH pushes it
 * up towards Q / (1 - fSell), so a trade never leaves the pool where forging and band moves refuse to work (each
 * limit is rounded to stay inside the band at the vault's own rounding). Null when the pool is already at or past
 * that edge (the PoolManager would refuse the limit), or the oracle has no price.
 */
export function tradeLimit(
  sqrtPoolX96: bigint,
  oraclePriceX96: bigint,
  fees: { sell: bigint; buy: bigint },
  sellEth: boolean,
): bigint | null {
  if (oraclePriceX96 === 0n || fees.sell >= ONE_E6 || fees.buy >= ONE_E6) return null;
  if (sellEth) {
    // One above the rounded-down root: the root's own price can fall a unit below the edge, outside the band.
    const limit = sqrtFromPriceX96((oraclePriceX96 * (ONE_E6 - fees.buy)) / ONE_E6) + 1n;
    return sqrtPoolX96 > limit ? limit : null;
  }
  const limit = sqrtFromPriceX96((oraclePriceX96 * ONE_E6) / (ONE_E6 - fees.sell));
  return sqrtPoolX96 < limit ? limit : null;
}
