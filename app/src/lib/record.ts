import type { DepositLog } from "./chain-data.ts";
import { strategyAssets, valueOf, type Holdings } from "./liquidity.ts";

/** The ETH (wei) and USDC (raw) one share held at launch, and the oracle price (USDC raw per wei) then. */
export type Launch = { time: number; eth: number; usdc: number; price: number };

/** A change to a strategy's share supply, or a fee it collected, in chain order. */
export type SupplyEvent = { block: bigint; logIndex: number } & (
  | { kind: "deposit" | "withdraw"; shares: bigint }
  | { kind: "fee"; fee0: bigint; fee1: bigint }
);

/** Dollars per $1,000 put in at launch. `band` is the gross gap to holding less the fees, and `cut` is the creator's share. */
export type Ledger = { worth: number; hold: number; diff: number; diffPct: number; fees: number; band: number; cut: number };

type Ordered = { block: bigint; logIndex: number };
const byChainOrder = (a: Ordered, b: Ordered) => (a.block !== b.block ? (a.block < b.block ? -1 : 1) : a.logIndex - b.logIndex);

/** The share the first depositor bought: what it held and what ETH was worth at that moment. */
export function launchOf(
  deposits: DepositLog[],
  priceAt: (block: bigint) => number,
  timeAt: (block: bigint) => number,
): Launch | null {
  if (deposits.length === 0) return null;
  const first = [...deposits].sort(byChainOrder)[0];
  const shares = Number(first.shares);
  return { time: timeAt(first.block), eth: Number(first.amount0) / shares, usdc: Number(first.amount1) / shares, price: priceAt(first.block) };
}

/**
 * Fees one share has earned since launch, in USDC raw units, valued at today's price. Each fee is split over the supply
 * at the moment it landed. The whole fee counts, including the part routed to the keeper budget, because a share's
 * worth (strategyAssets) counts the budget too.
 */
export function feesPerShare(events: SupplyEvent[], price: number): number {
  let supply = 0n;
  let perShare = 0;
  for (const e of [...events].sort(byChainOrder)) {
    if (e.kind !== "fee") supply += e.kind === "deposit" ? e.shares : -e.shares;
    else if (supply > 0n) perShare += (Number(e.fee0) * price + Number(e.fee1)) / Number(supply);
  }
  return perShare;
}

const launchValue = (l: Launch) => l.eth * l.price + l.usdc;

/**
 * What $1,000 put in at launch is worth now against holding the same tokens, as a depositor would take it home: the
 * vault charges the creator's cut only on a gain over holding, so the cut comes off the gain and nothing else.
 */
export function liveRecord(
  launch: Launch,
  now: { valuePerShare: number; price: number },
  feesPerShareRaw: number,
  cutE6: number,
): Ledger | null {
  const atLaunch = launchValue(launch);
  if (now.price === 0 || now.valuePerShare === 0 || atLaunch === 0) return null;
  const shares = 1000e6 / atLaunch;
  const gross = (shares * now.valuePerShare) / 1e6;
  const hold = (shares * (launch.eth * now.price + launch.usdc)) / 1e6;
  const cut = (cutE6 / 1e6) * Math.max(0, gross - hold);
  const worth = gross - cut;
  const fees = (shares * feesPerShareRaw) / 1e6;
  return { worth, hold, diff: worth - hold, diffPct: (worth / hold - 1) * 100, fees, band: gross - hold - fees, cut };
}

/** A share's worth in USDC raw units at this pool price and oracle price; 0 once every share is gone. */
export function valuePerShare(s: Holdings, sqrtPool: number, price: number): number {
  if (s.totalShares === 0n) return 0;
  return valueOf(strategyAssets(s, sqrtPool), price) / Number(s.totalShares);
}

/**
 * The strategy and holding lines for $1,000 put in at launch, before the cut like the backtest chart. Snapshots are
 * taken in the order given; without any the chart is the straight line from launch to now.
 */
export function recordSeries(
  launch: Launch,
  points: { time: number; valuePerShare: number; price: number }[],
  now: { time: number; valuePerShare: number; price: number },
): { times: number[]; strat: number[]; hold: number[]; putIn: 1000 } {
  const k = 1000 / launchValue(launch);
  const all = [...points, now];
  return {
    times: [launch.time, ...all.map((p) => p.time)],
    strat: [1000, ...all.map((p) => p.valuePerShare * k)],
    hold: [1000, ...all.map((p) => (launch.eth * p.price + launch.usdc) * k)],
    putIn: 1000,
  };
}
