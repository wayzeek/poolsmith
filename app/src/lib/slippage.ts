export const MIN_SLIPPAGE_BPS = 10;
export const MAX_SLIPPAGE_BPS = 5000;
export const SLIPPAGE_RULE = "Use a tolerance from 0.1% to 50%. Estimates leave out fees the vault collects first, and zero would almost always revert.";

/** Percent string to whole basis points, or null when it is not a number inside the allowed band. */
export function slippageBps(input: string): number | null {
  const n = Number(input);
  if (input.trim() === "" || !Number.isFinite(n)) return null;
  const bps = Math.round(n * 100);
  return bps >= MIN_SLIPPAGE_BPS && bps <= MAX_SLIPPAGE_BPS ? bps : null;
}

/** Floors an estimate to an integer, then takes `bps` off it in bigint arithmetic. Null for NaN, Infinity or negatives. */
export function minusBps(estimate: number, bps: number): bigint | null {
  if (!Number.isFinite(estimate) || estimate < 0) return null;
  return (BigInt(Math.floor(estimate)) * BigInt(10_000 - bps)) / 10_000n;
}
