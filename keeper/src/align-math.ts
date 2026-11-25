// The aligner's arithmetic, kept free of any chain access so it can be tested on its own. Prices are Q96 values of USDC
// raw units per wei, as in the vault; sqrt prices are Q64.96 as in the PoolManager.
const Q96 = 2n ** 96n;
const ONE_E6 = 1_000_000n;
/** An oracle reading older than one heartbeat (1e6 millionths of it) is stale, as in the vault and AlignPool. */
export const MAX_ORACLE_AGE_E6 = 1_000_000n;
/** v4's TickMath bounds on a sqrt price. */
const MIN_SQRT_PRICE = 4295128739n;
const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n;

/** Integer square root, rounded down. */
export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let r = n;
  let y = (r + 1n) / 2n;
  while (y < r) {
    r = y;
    y = (r + n / r) / 2n;
  }
  return r;
}

/** The sqrt price of a price, as AlignPool.sqrtPriceFromX96 computes it: sqrt(P x 2^96), kept inside v4's legal range. */
export function sqrtFromPriceX96(priceX96: bigint): bigint {
  let root = isqrt(priceX96 * Q96);
  if (root < MIN_SQRT_PRICE) root = MIN_SQRT_PRICE + 1n;
  if (root >= MAX_SQRT_PRICE) root = MAX_SQRT_PRICE - 1n;
  return root;
}

/** The pool's price from its sqrt price, rounded down like the vault's `_priceFromSqrt`. */
export function priceFromSqrt(sqrtPriceX96: bigint): bigint {
  return (sqrtPriceX96 * sqrtPriceX96) / Q96;
}

/**
 * The vault's `_insideBand`, in the same integer arithmetic: (1 - fBuy) Q <= P <= Q / (1 - fSell). `fees` are the
 * hook's current fees in millionths. Forge and poke revert with PriceOutsideBand when this is false.
 */
export function insideBand(sqrtPriceX96: bigint, oraclePriceX96: bigint, fees: { sell: bigint; buy: bigint }): boolean {
  if (fees.sell >= ONE_E6 || fees.buy >= ONE_E6) return false;
  const pool = priceFromSqrt(sqrtPriceX96);
  const lower = (oraclePriceX96 * (ONE_E6 - fees.buy)) / ONE_E6;
  const upper = (oraclePriceX96 * ONE_E6) / (ONE_E6 - fees.sell);
  return pool >= lower && pool <= upper;
}

/**
 * The sqrt prices of the band's two edges, each rounded to stay inside the band at the vault's own rounding (so
 * `insideBand` holds at both). The upper edge is the rounded-down root of Q / (1 - fSell), whose price can only be at or
 * under the edge. The lower edge is one above the rounded-down root of (1 - fBuy) Q, since that root's own price can
 * fall a unit below the edge, outside the band. Null when a fee is a hundred percent or more.
 */
export function bandEdges(oraclePriceX96: bigint, fees: { sell: bigint; buy: bigint }): { lower: bigint; upper: bigint } | null {
  if (fees.sell >= ONE_E6 || fees.buy >= ONE_E6) return null;
  return {
    lower: sqrtFromPriceX96((oraclePriceX96 * (ONE_E6 - fees.buy)) / ONE_E6) + 1n,
    upper: sqrtFromPriceX96((oraclePriceX96 * ONE_E6) / (ONE_E6 - fees.sell)),
  };
}

/**
 * The swap that brings the pool back into the band, as the backtest's arbitrageur does: sell ETH (zeroForOne) down to
 * the upper edge when the pool is above the band, USDC up to the lower edge when below, with that edge as the limit
 * so the swap stops there and never overshoots. Null when the pool is already inside the band (a pool exactly at an
 * edge is inside, so the swap would be a no-op), or the oracle has no usable price.
 */
export function alignPlan(
  poolSqrtX96: bigint,
  oraclePriceX96: bigint,
  fees: { sell: bigint; buy: bigint },
): { zeroForOne: boolean; limitSqrtX96: bigint } | null {
  if (oraclePriceX96 === 0n || insideBand(poolSqrtX96, oraclePriceX96, fees)) return null;
  const edges = bandEdges(oraclePriceX96, fees);
  if (!edges) return null;
  if (poolSqrtX96 > edges.upper) return { zeroForOne: true, limitSqrtX96: edges.upper };
  if (poolSqrtX96 < edges.lower) return { zeroForOne: false, limitSqrtX96: edges.lower };
  return null;
}

/**
 * The same swap for a plain pool such as the outside pool the zapper trades through: its only cost is its own fee,
 * charged on both sides, so it is left alone while it sits within that fee of the oracle and aligned back to that
 * fee's edge past it.
 * `feeE6` is the pool's fee in millionths (450 for 0.045%).
 */
export function outsidePlan(poolSqrtX96: bigint, oraclePriceX96: bigint, feeE6: bigint) {
  return alignPlan(poolSqrtX96, oraclePriceX96, { sell: feeE6, buy: feeE6 });
}

/**
 * How much of the input to offer: the cap, the balance, and for ETH the balance less a gas reserve, whichever is least.
 * Zero when nothing can be spent.
 */
export function spendable(cap: bigint, balance: bigint, reserve: bigint): bigint {
  const have = balance > reserve ? balance - reserve : 0n;
  return cap < have ? cap : have;
}

/** The wait after the n-th failure in a row (1 is the first): the base doubled each time, never beyond the ceiling. */
export function backoffMs(failures: number, baseMs: number, maxMs: number): number {
  if (failures <= 0) return 0;
  return Math.min(maxMs, baseMs * 2 ** (failures - 1));
}

/**
 * AutopilotLib's gas budget (src/libraries/AutopilotLib.sol), mirrored so the keeper sets the same explicit gas limit
 * the AlignPool script does. An estimate would land on the hook's skip path, which runs no rebalance, so the limit is
 * set by hand. align-math.test.ts pins these figures against the Solidity file.
 */
export const AUTOPILOT = {
  maxCandidates: 2,
  rebalanceGasCap: 850_000n,
  settleReserve: 120_000n,
  preloopGas: 40_000n,
  postReserve: 200_000n,
  swapBodyAllowance: 400_000n,
} as const;

/** AutopilotLib.gasFor: the gas limit for a swap that carries `candidates` ids and rebalances all of them. */
export function autopilotGasFor(candidates: number): bigint {
  const a = AUTOPILOT;
  const minGas = a.preloopGas + a.rebalanceGasCap + a.settleReserve + a.postReserve;
  return a.swapBodyAllowance + minGas + BigInt(Math.max(candidates - 1, 0)) * a.rebalanceGasCap;
}
