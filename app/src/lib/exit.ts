import type { AccountData, StrategyData } from "./types.ts";
import { valueOf, type Assets } from "./liquidity.ts";

export type ExitEstimate = {
  /** Value the withdrawal pays out before the royalty, USDC raw units. */
  gross: number;
  /** Value of holding the basis slice being withdrawn. */
  held: number;
  /** This withdrawal's result against holding. */
  result: number;
  /** Lifetime realised result after this withdrawal. */
  realisedAfter: number;
  /** Royalty in USDC raw units. */
  royalty: number;
  payout0: number;
  payout1: number;
};

/**
 * Mirrors the design's royalty arithmetic at a given price: basis slice g = q/s, held value H, payout value A,
 * R = realised + A - H, royalty = rate * max(0, R - charged). An estimate only: the vault prices the exit at its
 * own oracle reading and rounds in its own favour.
 */
export function estimateExit(
  s: StrategyData,
  a: AccountData,
  assets: Assets,
  price: number,
  shares: bigint,
  /** True when the oracle is more than two heartbeats stale: the vault then charges no royalty. */
  unpriced = false,
): ExitEstimate | null {
  if (a.shares === 0n || shares <= 0n || shares > a.shares || s.totalShares === 0n) return null;
  const q = Number(shares);
  const g = q / Number(a.shares);
  const held = g * (Number(a.basis0) * price + Number(a.basis1));
  const frac = q / Number(s.totalShares);
  const gross = frac * valueOf(assets, price);
  const result = gross - held;
  const realisedAfter = Number(a.realised) + result;
  const owed = Number(a.carry) + (s.config.royaltyE6 / 1e6) * Math.max(0, realisedAfter - Number(a.charged));
  const royalty = unpriced ? 0 : Math.min(gross, owed);
  const keep = gross > 0 ? 1 - royalty / gross : 1;
  return {
    gross,
    held,
    result,
    realisedAfter,
    royalty,
    payout0: frac * assets.eth * keep,
    payout1: frac * assets.usdc * keep,
  };
}
