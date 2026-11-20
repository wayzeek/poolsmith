import { estimateExit, type ExitEstimate } from "./exit.ts";
import { valueOf, type Assets } from "./liquidity.ts";
import { minusBps } from "./slippage.ts";
import type { AccountData, StrategyData } from "./types.ts";

/** USDC raw units (6 decimals) as dollars. */
export const usdOf = (raw: number) => raw / 1e6;

/** Dollars per ETH from the price in USDC raw units per wei. */
export const ethUsd = (pricePerWei: number) => pricePerWei * 1e12;

/** One depositor's stake in a strategy, in dollars at the oracle price. */
export type Position = {
  /** What was put in, valued at the price of each deposit, scaled to what remains after any withdrawals. */
  putIn: number;
  /** What the remaining basis would be worth if simply held. */
  hold: number;
  /** What the shares are worth now. */
  have: number;
  eth: number;
  usdc: number;
  /** Creator's cut if everything were withdrawn now. */
  cutNow: number;
  /** What the position is worth against what was put in, in percent: the plain change in your money. */
  changePct: number | null;
  /** False when no deposit could be read, so "put in" is only today's holding value and there is no change to report. */
  putInKnown: boolean;
  /** Result against holding as a percentage, after the creator's cut, or null with nothing held. */
  resultPct: number | null;
};

export type DepositRecord = { amount0: number; amount1: number; price: number };

/**
 * Deposits valued at the price each was made at, scaled to what remains. The vault keeps only the remaining basis in
 * tokens, so the factor is (deposits at their own prices) / (deposits at today's price), applied to the remaining
 * basis at today's price. With one deposit and no withdrawal this is exactly the deposit's value then.
 */
export function putInValue(deposits: DepositRecord[], basis0: number, basis1: number, priceNow: number): number {
  const nowValue = deposits.reduce((n, d) => n + d.amount0 * priceNow + d.amount1, 0);
  const thenValue = deposits.reduce((n, d) => n + d.amount0 * d.price + d.amount1, 0);
  const remaining = basis0 * priceNow + basis1;
  if (nowValue <= 0 || thenValue <= 0) return remaining;
  return (thenValue / nowValue) * remaining;
}

export function positionOf(
  s: StrategyData,
  a: AccountData,
  assets: Assets,
  price: number,
  deposits: DepositRecord[] = [],
  unpriced = false,
): Position | null {
  if (a.shares === 0n || s.totalShares === 0n) return null;
  const hold = Number(a.basis0) * price + Number(a.basis1);
  const frac = Number(a.shares) / Number(s.totalShares);
  const have = frac * valueOf(assets, price);
  const exit = estimateExit(s, a, assets, price, a.shares, unpriced);
  const put = putInValue(deposits, Number(a.basis0), Number(a.basis1), price);
  const known = deposits.some((d) => d.amount0 * d.price + d.amount1 > 0);
  const cut = exit?.royalty ?? 0;
  return {
    putIn: usdOf(put),
    putInKnown: known,
    hold: usdOf(hold),
    have: usdOf(have),
    eth: (frac * assets.eth) / 1e18,
    usdc: (frac * assets.usdc) / 1e6,
    cutNow: usdOf(exit?.royalty ?? 0),
    // Both figures are net of the creator's cut, so they reconcile: what you would keep against what you put in, and against holding.
    changePct: known && put > 0 ? ((have - cut) / put - 1) * 100 : null,
    resultPct: hold > 0 ? ((have - cut) / hold - 1) * 100 : null,
  };
}

/**
 * What a withdrawal pays out, net of the creator's cut, from the same estimate the transaction's minimums come from, so
 * the screen cannot promise more than the vault will pay. `min0` and `min1` are the minimums that are sent.
 */
export function withdrawPreview(est: ExitEstimate, min0: bigint, min1: bigint) {
  return {
    eth: est.payout0 / 1e18,
    usdc: est.payout1 / 1e6,
    worth: usdOf(est.gross - est.royalty),
    cut: usdOf(est.royalty),
    minEth: Number(min0) / 1e18,
    minUsdc: Number(min1) / 1e6,
  };
}

export type DepositQuote = {
  /** USDC (raw units) that matches the ETH at the strategy's current mix. */
  usdcNeeded: number;
  /** The most USDC the deposit may take, with price protection. */
  max1: bigint;
  estShares: bigint;
  minShares: bigint;
  /** What the deposit is worth in dollars, at the oracle price. */
  worth: number;
};

/**
 * What a deposit of `wei` ETH buys. The vault mints shares by the strategy's mix, so the USDC that matches the ETH is
 * the strategy's USDC per ETH, not the market price. Returns null when the strategy holds no ETH or no USDC to match.
 */
export function quoteDeposit(s: StrategyData, assets: Assets, price: number, wei: bigint, slipBps: number): DepositQuote | null {
  if (wei <= 0n || assets.eth <= 0 || assets.usdc <= 0 || s.totalShares === 0n) return null;
  const usdcNeeded = (Number(wei) * assets.usdc) / assets.eth;
  const max1 = minusBps(usdcNeeded * (1 + slipBps / 10_000), 0);
  const frac = Number(wei) / assets.eth;
  if (max1 === null || !Number.isFinite(frac)) return null;
  const estShares = BigInt(Math.floor(frac * Number(s.totalShares)));
  const minShares = (estShares * BigInt(10_000 - slipBps)) / 10_000n;
  return { usdcNeeded, max1: max1 + 1n, estShares, minShares, worth: usdOf(Number(wei) * price + usdcNeeded) };
}

/** Largest ETH amount (wei) the wallet can deposit: both balances count, and some ETH is kept for the network fee. */
/** ETH kept back by Max for the transaction's network fee: 0.005 ETH, a round allowance chosen here, since the fee is only known at signing. */
export const GAS_RESERVE_WEI = 5_000_000_000_000_000n;

export function maxDepositWei(ethBalance: bigint, usdcBalance: bigint, assets: Assets, gasReserve = GAS_RESERVE_WEI): bigint {
  if (assets.eth <= 0 || assets.usdc <= 0) return 0n;
  const byEth = ethBalance > gasReserve ? ethBalance - gasReserve : 0n;
  const byUsdc = (Number(usdcBalance) * assets.eth) / assets.usdc;
  const cap = Math.min(Number(byEth), byUsdc);
  if (!Number.isFinite(cap) || cap <= 0) return 0n;
  // round down to four decimals of ETH so the box shows a tidy number
  const unit = 100_000_000_000_000n;
  return (BigInt(Math.floor(cap)) / unit) * unit;
}
