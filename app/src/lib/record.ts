import type { DepositLog } from "./chain-data.ts";
import type { Deployment } from "./chains.ts";
import { priceFromX96, strategyAssets, valueOf, type Holdings } from "./liquidity.ts";

/** The ETH (wei) and USDC (raw) one share held at launch, and the oracle price (USDC raw per wei) then. */
export type Launch = { time: number; eth: number; usdc: number; price: number };

/** A change to a strategy's share supply, or a fee it collected, in chain order. */
export type SupplyEvent = { block: bigint; logIndex: number } & (
  | { kind: "deposit" | "withdraw"; shares: bigint }
  | { kind: "fee"; fee0: bigint; fee1: bigint }
);

/** Dollars per $1,000 put in at launch. `band` is the gross gap to holding less the fees, and `cut` is the creator's share. */
export type Ledger = { worth: number; hold: number; diff: number; diffPct: number; fees: number; band: number; cut: number };

/**
 * Shares the vault mints at forge but never hands out: it sets totalShares to SEED_SHARES and emits Deposited for
 * SEED_SHARES - LOCKED_SHARES (PoolsmithVault.sol:53 and :515-527), so a supply walked from events starts this far short.
 */
export const LOCKED_SHARES = 1_000_000_000n;

type Ordered = { block: bigint; logIndex: number };
const byChainOrder = (a: Ordered, b: Ordered) => (a.block !== b.block ? (a.block < b.block ? -1 : 1) : a.logIndex - b.logIndex);

/** The share the first depositor bought: what it held and what ETH was worth at that moment. */
export function launchOf(
  deposits: DepositLog[],
  priceAt: (block: bigint) => number,
  timeAt: (block: bigint) => number,
): Launch | null {
  if (deposits.length === 0) return null;
  // The forge deposit's shares leave out LOCKED_SHARES, which shifts a share's amounts by about 1e-9 of their size.
  const first = [...deposits].sort(byChainOrder)[0];
  const shares = Number(first.shares);
  return { time: timeAt(first.block), eth: Number(first.amount0) / shares, usdc: Number(first.amount1) / shares, price: priceAt(first.block) };
}

/**
 * Fees one share has earned since launch, in USDC raw units, valued at today's price. Each fee is split over the supply
 * at the moment it landed. The whole fee counts, including the part routed to the keeper budget, because a share's
 * worth (strategyAssets) counts the budget too. The walk starts from the locked shares, which earn fees even after
 * every depositor has left.
 */
export function feesPerShare(events: SupplyEvent[], price: number): number {
  let supply = LOCKED_SHARES;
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
 * put in time order and any outside launch to now are dropped; without any the chart is the straight line from launch
 * to now.
 */
export function recordSeries(
  launch: Launch,
  points: { time: number; valuePerShare: number; price: number }[],
  now: { time: number; valuePerShare: number; price: number },
): { times: number[]; strat: number[]; hold: number[]; putIn: 1000 } {
  const k = 1000 / launchValue(launch);
  const inSpan = points.filter((p) => p.time >= launch.time && p.time <= now.time).sort((a, b) => a.time - b.time);
  const all = [...inSpan, now];
  return {
    times: [launch.time, ...all.map((p) => p.time)],
    strat: [1000, ...all.map((p) => p.valuePerShare * k)],
    hold: [1000, ...all.map((p) => (launch.eth * p.price + launch.usdc) * k)],
    putIn: 1000,
  };
}

/** One of the keeper's hourly snapshots: the pool and oracle prices then, and each strategy's value per share. */
export type SnapshotPoint = { time: number; sqrtPool: number; price: number; valuePerShare: Map<number, number> };

type StoredStrategy = { id: number } & { [K in keyof Holdings]: Holdings[K] extends bigint ? string : number };
type StoredRow = { time: number; sqrtPriceX96: string; oraclePriceX96: string; strategies: StoredStrategy[] };

/**
 * The keeper's `/snapshots` body as points the record chart reads. A body for another vault or chain, or one that is
 * not a snapshot file at all, gives no points, so the chart falls back to the straight line from launch to now.
 */
export function parseSnapshotRows(body: unknown, d: Deployment, chainId: number): SnapshotPoint[] {
  const b = body as { chainId?: unknown; vault?: unknown; rows?: unknown } | null;
  if (!b || b.chainId !== chainId || typeof b.vault !== "string" || b.vault.toLowerCase() !== d.vault.toLowerCase()) return [];
  if (!Array.isArray(b.rows)) return [];
  // The vault reads price 0 when its feed is broken, and an hour without a price cannot be valued against holding.
  return (b.rows as StoredRow[]).filter((r) => BigInt(r.oraclePriceX96) > 0n).map((r) => {
    const sqrtPool = Number(BigInt(r.sqrtPriceX96)) / 2 ** 96;
    const price = priceFromX96(BigInt(r.oraclePriceX96));
    const perShare = new Map(
      r.strategies.map((s) => [
        s.id,
        valuePerShare(
          {
            baseLower: s.baseLower,
            baseUpper: s.baseUpper,
            limitLower: s.limitLower,
            limitUpper: s.limitUpper,
            floorLiquidity: BigInt(s.floorLiquidity),
            baseLiquidity: BigInt(s.baseLiquidity),
            limitLiquidity: BigInt(s.limitLiquidity),
            idle0: BigInt(s.idle0),
            idle1: BigInt(s.idle1),
            budget0: BigInt(s.budget0),
            budget1: BigInt(s.budget1),
            totalShares: BigInt(s.totalShares),
          },
          sqrtPool,
          price,
        ),
      ]),
    );
    return { time: r.time, sqrtPool, price, valuePerShare: perShare };
  });
}
