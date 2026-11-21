import { minusBps } from "./slippage.ts";
import { swapExactIn, type PoolState } from "./zap.ts";

/**
 * Splitting one token into a forge's first deposit. A strategy is forged with ETH and USDC of equal value at the oracle
 * price, and forging must be called by the smith itself, so the swap happens first, on its own, through the plain outside
 * pool. This works out how much of the typed amount to swap so that what is kept and what comes back are worth the same.
 *
 * The result is an estimate from the pool's liquidity. The swap's minimum output, not this estimate, is what the contract
 * enforces; the forge afterwards uses what the swap actually returned.
 */

export type SeedSplit = {
  /** Input to swap, in raw units of the typed token. */
  swapIn: bigint;
  /** The least the swap may return, which the contract enforces. */
  minOut: bigint;
  /** What the swap is expected to return, raw units of the other token. */
  expectOut: number;
  /** Expected seed after the swap, raw units: wei and USDC. */
  eth: number;
  usdc: number;
  /** Value paid to the pool's fee and price impact against the typed amount: 0.002 is 0.2%. */
  cost: number;
};

export type SeedInput = {
  /** The token the creator types and pays with. */
  mode: "eth" | "usdc";
  /** The typed amount in raw units: all of it is spent. */
  amountIn: bigint;
  /** The oracle's price: USDC raw units per wei. */
  price: number;
  /** The outside pool and its fee in millionths; null when it could not be read. */
  outside: (PoolState & { fee: number }) | null;
  slipBps: number;
};

export function splitSeed({ mode, amountIn, price, outside, slipBps }: SeedInput): SeedSplit | null {
  const A = Number(amountIn);
  if (!outside || !(A > 0) || !(price > 0) || !(outside.liquidity > 0)) return null;
  const zeroForOne = mode === "eth";
  const out = (x: number) => swapExactIn(outside, zeroForOne, x, outside.fee);
  // Positive while more than half the value is still unswapped; it falls as more is swapped.
  const gap = (x: number) => {
    const got = out(x).out;
    return zeroForOne ? (A - x) * price - got : A - x - got * price;
  };
  let lo = 0;
  let hi = A;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) > 0) lo = mid;
    else hi = mid;
  }
  const x = Math.floor((lo + hi) / 2);
  const r = out(x);
  // A pool that cannot take the swap at all, or only part of it, leaves too little on one side.
  if (!(r.out > 0) || r.used < x * 0.999) return null;
  const minOut = minusBps(r.out, slipBps);
  if (minOut === null || minOut <= 0n) return null;
  const eth = zeroForOne ? A - x : r.out;
  const usdc = zeroForOne ? r.out : A - x;
  const worthIn = zeroForOne ? A * price : A;
  const cost = Math.max(0, 1 - (eth * price + usdc) / worthIn);
  return { swapIn: BigInt(x), minOut, expectOut: r.out, eth, usdc, cost };
}
