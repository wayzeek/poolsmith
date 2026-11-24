import type { StrategyData } from "./types.ts";

const Q96 = 2 ** 96;
const MIN_TICK = -887272;
const MAX_TICK = 887272;

export function sqrtAtTick(tick: number): number {
  return Math.pow(1.0001, tick / 2);
}

/** sqrt(price) as a float from the oracle's Q96 price (USDC raw per wei). */
export function sqrtFromPriceX96(priceX96: bigint): number {
  return Math.sqrt(Number(priceX96) / Q96);
}

/** Token amounts (raw units) a position of liquidity L holds between two ticks at the given sqrt price. */
export function amountsForLiquidity(L: number, sqrtP: number, tickLower: number, tickUpper: number): [number, number] {
  const a = sqrtAtTick(tickLower);
  const b = sqrtAtTick(tickUpper);
  if (sqrtP <= a) return [(L * (b - a)) / (a * b), 0];
  if (sqrtP >= b) return [0, L * (b - a)];
  return [(L * (b - sqrtP)) / (sqrtP * b), L * (sqrtP - a)];
}

export type Assets = { eth: number; usdc: number };

/** The fields that say what a strategy holds; a full StrategyData satisfies it. */
export type Holdings = Pick<
  StrategyData,
  | "floorLiquidity"
  | "baseLiquidity"
  | "limitLiquidity"
  | "baseLower"
  | "baseUpper"
  | "limitLower"
  | "limitUpper"
  | "idle0"
  | "idle1"
  | "budget0"
  | "budget1"
  | "totalShares"
>;

/** Everything a strategy holds, in raw units: three positions, idle balances and the keeper budget. */
export function strategyAssets(s: Holdings, sqrtP: number): Assets {
  const [f0, f1] = amountsForLiquidity(Number(s.floorLiquidity), sqrtP, MIN_TICK, MAX_TICK);
  const [b0, b1] = amountsForLiquidity(Number(s.baseLiquidity), sqrtP, s.baseLower, s.baseUpper);
  const [l0, l1] =
    s.limitLiquidity > 0n
      ? amountsForLiquidity(Number(s.limitLiquidity), sqrtP, s.limitLower, s.limitUpper)
      : [0, 0];
  return {
    eth: f0 + b0 + l0 + Number(s.idle0) + Number(s.budget0),
    usdc: f1 + b1 + l1 + Number(s.idle1) + Number(s.budget1),
  };
}

/**
 * The strategy's liquidity that is active at this price: the full-range floor, plus the base and limit positions when
 * the price sits inside them. This is what the strategy adds to the pool's in-range liquidity.
 */
export function inRangeLiquidity(s: StrategyData, sqrtP: number): number {
  const inside = (lower: number, upper: number) => sqrtP >= sqrtAtTick(lower) && sqrtP < sqrtAtTick(upper);
  let L = Number(s.floorLiquidity);
  if (inside(s.baseLower, s.baseUpper)) L += Number(s.baseLiquidity);
  if (s.limitLiquidity > 0n && inside(s.limitLower, s.limitUpper)) L += Number(s.limitLiquidity);
  return L;
}

/** Value in USDC raw units at the oracle price (USDC raw per wei). */
export function valueOf(a: Assets, pricePerWei: number): number {
  return a.eth * pricePerWei + a.usdc;
}

export function priceFromX96(priceX96: bigint): number {
  return Number(priceX96) / Q96;
}
