// The pool's activity: its swaps and the vault's deposits, withdrawals, forges and band moves, merged newest first into
// one list the app pages through, and the pool's 24-hour volume and fees from the same swaps. Pure, so it is tested.
import { decodeEventLog } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import type { StoredLog } from "./indexer.ts";

/** One swap on Poolsmith's pool, as indexed (amounts are the swapper's: negative is paid in, positive taken out). */
export type StoredSwap = {
  blockNumber: number;
  logIndex: number;
  transactionHash: string;
  sender: string;
  /** The transaction's sender: the account behind the swap. Filled in after indexing; absent until then. */
  from?: string;
  /** ETH, in wei, as a decimal string. */
  amount0: string;
  /** USDC, in its smallest unit, as a decimal string. */
  amount1: string;
  /** The pool's price after the swap, as sqrtPriceX96 in decimal. */
  sqrtPriceX96: string;
  /** The LP fee charged, in millionths. */
  fee: number;
};

export type ActivityKind = "buy" | "sell" | "deposit" | "withdraw" | "forge" | "move";

export type ActivityRow = {
  kind: ActivityKind;
  /** Unix seconds. */
  time: number;
  blockNumber: number;
  logIndex: number;
  tx: string;
  /** Who did it: the account behind the swap, the depositor, the smith, or the caller who moved the band. */
  who: string;
  /** For a swap, the contract it went through (a router, the zapper or the price aligner). */
  via?: string;
  /** ETH and USDC in whole units; absolute, the kind says which way. Zero where the event has none. */
  eth: number;
  usdc: number;
  /** Dollars per ETH: after a swap, or the middle of a moved band. Null where it means nothing. */
  price: number | null;
  strategyId: number | null;
  /** For a swap, the fee it paid to the pool's liquidity, in dollars. */
  feeUsd?: number;
  /** A move's new band, in dollars per ETH. */
  low?: number;
  high?: number;
};

export type Filter = { kind: "all" } | { kind: "swaps" } | { kind: "liquidity" } | { kind: "strategy"; id: number };

const Q96 = 2 ** 96;
/** Dollars per ETH from a sqrtPriceX96 (ETH is currency0 with 18 decimals, USDC currency1 with 6). */
export const usdPerEth = (sqrtPriceX96: string | bigint) => (Number(sqrtPriceX96) / Q96) ** 2 * 1e12;
/** Dollars per ETH at a tick. */
export const usdAtTick = (tick: number) => 1.0001 ** tick * 1e12;

/** Unix seconds for a block, interpolated between the block-time anchors the indexer recorded (sorted by block). */
export function timeAt(anchors: [number, number][], block: number): number {
  if (anchors.length === 0) return 0;
  if (anchors.length === 1) return anchors[0][1] + (block - anchors[0][0]);
  let i = anchors.findIndex(([b]) => b >= block);
  if (i <= 0) i = i === 0 ? 1 : anchors.length - 1;
  const [b0, t0] = anchors[i - 1];
  const [b1, t1] = anchors[i];
  return Math.round(t0 + ((block - b0) * (t1 - t0)) / Math.max(1, b1 - b0));
}

/**
 * The LP fee a swap paid, in dollars: charged on what the swapper paid in, at the swap's own fee, valued at the price
 * after the swap when it is ETH. The Swap event's amounts leave out what the hook's afterSwap returns: Poolsmith's hook
 * returns a delta only on an autopilot swap (the reward paid to the swapper for moving a band).
 */
export function swapFeeUsd(s: StoredSwap): number {
  const a0 = Number(BigInt(s.amount0)) / 1e18;
  const a1 = Number(BigInt(s.amount1)) / 1e6;
  const paidIn = a0 < 0 ? -a0 * usdPerEth(s.sqrtPriceX96) : a1 < 0 ? -a1 : 0;
  return (paidIn * s.fee) / 1e6;
}

export function swapRow(s: StoredSwap, time: number): ActivityRow {
  const eth = Number(BigInt(s.amount0)) / 1e18;
  return {
    // ETH out to the swapper is a buy; a swap that moves no ETH (an exact-USDC swap rounding to zero) counts as one too.
    kind: eth >= 0 ? "buy" : "sell",
    time,
    blockNumber: s.blockNumber,
    logIndex: s.logIndex,
    tx: s.transactionHash,
    // The account that sent the transaction; the PoolManager's sender is only the router or contract it went through.
    who: s.from ?? s.sender,
    via: s.sender,
    eth: Math.abs(eth),
    usdc: Math.abs(Number(BigInt(s.amount1)) / 1e6),
    price: usdPerEth(s.sqrtPriceX96),
    strategyId: null,
    feeUsd: swapFeeUsd(s),
  };
}

/** The vault's logs the list shows; fees collected, royalties, retirements and cancelled nonces are left out. */
export function vaultRow(l: StoredLog, time: number): ActivityRow | null {
  let ev;
  try {
    ev = decodeEventLog({ abi: vaultAbi, topics: l.topics as [`0x${string}`, ...`0x${string}`[]], data: l.data as `0x${string}` });
  } catch {
    return null;
  }
  const base = { time, blockNumber: l.blockNumber, logIndex: l.logIndex, tx: l.transactionHash };
  const a = ev.args as Record<string, unknown>;
  const id = Number(a.strategyId);
  switch (ev.eventName) {
    case "Deposited":
      return { ...base, kind: "deposit", who: String(a.account), eth: Number(a.amount0) / 1e18, usdc: Number(a.amount1) / 1e6, price: null, strategyId: id };
    case "Withdrawn":
      return { ...base, kind: "withdraw", who: String(a.account), eth: Number(a.payout0) / 1e18, usdc: Number(a.payout1) / 1e6, price: null, strategyId: id };
    case "StrategyForged":
      return { ...base, kind: "forge", who: String(a.smith), eth: 0, usdc: 0, price: null, strategyId: id };
    case "Rebalanced": {
      const lo = usdAtTick(Number(a.baseLower));
      const hi = usdAtTick(Number(a.baseUpper));
      return { ...base, kind: "move", who: String(a.caller), eth: 0, usdc: 0, price: Math.sqrt(lo * hi), strategyId: id, low: Math.min(lo, hi), high: Math.max(lo, hi) };
    }
    default:
      return null;
  }
}

/**
 * The vault logs a `Rebalanced` when a strategy is forged (its first placement) and when a rebalance leaves the band
 * where it was; neither moved anything, so only real moves are listed, as the strategy page does.
 */
export function realMoves(rows: ActivityRow[]): ActivityRow[] {
  const last = new Map<number, string>();
  const out: ActivityRow[] = [];
  for (const r of [...rows].sort(oldestFirst)) {
    if (r.kind !== "move") {
      out.push(r);
      continue;
    }
    const band = `${r.low}:${r.high}`;
    const prev = last.get(r.strategyId!);
    last.set(r.strategyId!, band);
    if (prev !== undefined && prev !== band) out.push(r);
  }
  return out;
}

const oldestFirst = (a: ActivityRow, b: ActivityRow) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex;
export const newestFirst = (a: ActivityRow, b: ActivityRow) => -oldestFirst(a, b);

export function matches(r: ActivityRow, f: Filter): boolean {
  switch (f.kind) {
    case "all":
      return true;
    case "swaps":
      return r.kind === "buy" || r.kind === "sell";
    case "liquidity":
      return r.kind === "deposit" || r.kind === "withdraw" || r.kind === "forge" || r.kind === "move";
    case "strategy":
      return r.strategyId === f.id;
  }
}

/** A cursor names the last row shown, as "block:logIndex"; the next page starts strictly before it. */
export const cursorOf = (r: ActivityRow) => `${r.blockNumber}:${r.logIndex}`;

/** One page of `rows`, which must already be newest first (the server keeps them so). */
export function page(rows: ActivityRow[], f: Filter, before: string | null, limit: number): { rows: ActivityRow[]; next: string | null } {
  const [cb, ci] = before ? before.split(":").map(Number) : [Infinity, Infinity];
  const older = (r: ActivityRow) => r.blockNumber < cb || (r.blockNumber === cb && r.logIndex < ci);
  const all = rows.filter((r) => matches(r, f) && older(r));
  const out = all.slice(0, limit);
  return { rows: out, next: all.length > limit ? cursorOf(out[out.length - 1]) : null };
}

/**
 * Volume and LP fees over the 24 hours before `now`, in dollars. Volume counts the USDC side of each swap; the fee is
 * charged on what the swapper paid in, at the swap's own fee, valued at the price after the swap when it is ETH.
 * The Swap event's amounts leave out what the hook's afterSwap returns: Poolsmith's hook returns a delta only on an
 * autopilot swap (the reward paid to the swapper for moving a band), so those few swaps are counted before the reward.
 */
export function stats24h(swaps: StoredSwap[], timeOfBlock: (block: number) => number, now: number) {
  let volume = 0;
  let fees = 0;
  let count = 0;
  for (const s of swaps) {
    if (timeOfBlock(s.blockNumber) < now - 86_400) continue;
    volume += Math.abs(Number(BigInt(s.amount1)) / 1e6);
    fees += swapFeeUsd(s);
    count++;
  }
  return { volume24h: volume, fees24h: fees, swaps24h: count };
}
