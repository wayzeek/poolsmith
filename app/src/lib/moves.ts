/** A strategy's recent rebalances as the strategy page lists them. */
import type { Address, Hex } from "viem";
import type { RebalanceLog } from "./chain-data.ts";
import { sqrtAtTick } from "./liquidity.ts";
import { usd } from "./copy.ts";

/** How many moves the strategy page lists, newest first. */
export const MOVES_SHOWN = 5;

/** USDC raw per wei to dollars per ETH: ETH has 18 decimals and USDC 6. */
const WEI_PER_USDC_UNIT = 1e12;

export type Move = {
  tx: Hex;
  logIndex: number;
  block: bigint;
  /** Unix seconds, or null when the block time could not be read. */
  time: number | null;
  /** The new base range, in dollars per ETH. */
  low: number;
  high: number;
  caller: Address;
  /** True when a swap re-centred the strategy on its way through the pool; false for a `poke`. */
  inSwap: boolean;
  /** What the caller was paid: ETH in wei and USDC in its smallest unit. */
  reward0: bigint;
  reward1: bigint;
};

/** Dollars per ETH at a pool tick (ETH is currency0, USDC currency1). */
export function tickToUsd(tick: number): number {
  return sqrtAtTick(tick) ** 2 * WEI_PER_USDC_UNIT;
}

/**
 * The strategy's moves, newest first, at most `limit` of them. The vault also logs `Rebalanced` when a strategy is
 * forged (its first placement) and when a rebalance leaves the range where it was; neither moved anything, so both are
 * left out.
 */
export function latestRebalances(logs: RebalanceLog[], strategyId: number, limit = MOVES_SHOWN): RebalanceLog[] {
  const mine = logs
    .filter((l) => l.strategyId === strategyId)
    .sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
  const moved = mine.filter((l, i) => i > 0 && (l.baseLower !== mine[i - 1].baseLower || l.baseUpper !== mine[i - 1].baseUpper));
  return moved.reverse().slice(0, limit);
}

export function toMove(l: RebalanceLog, time: number | null, inSwap: boolean): Move {
  return {
    tx: l.tx,
    logIndex: l.logIndex,
    block: l.block,
    time,
    low: tickToUsd(l.baseLower),
    high: tickToUsd(l.baseUpper),
    caller: l.caller,
    inSwap,
    reward0: l.reward0,
    reward1: l.reward1,
  };
}

/** What the caller was paid, in dollars, with ETH at `ethUsd`. */
export function paidUsd(m: Pick<Move, "reward0" | "reward1">, ethUsd: number): number {
  return (Number(m.reward0) / 1e18) * ethUsd + Number(m.reward1) / 1e6;
}

/** The payment as the list says it. */
export function paidText(paid: number): string {
  if (!(paid > 0)) return "unpaid";
  return paid < 0.005 ? "paid under $0.01" : `paid ${usd(paid, 2)}`;
}
