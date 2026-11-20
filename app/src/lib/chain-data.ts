import { getAbiItem, parseAbi, type Address, type PublicClient } from "viem";
import { keccak256, encodeAbiParameters, concatHex, pad, toHex } from "viem";
import { hookAbi, vaultAbi } from "@poolsmith/abi";
import type { Deployment } from "./chains";
import type { AccountData, StrategyData } from "./types.ts";

export async function loadStrategy(client: PublicClient, d: Deployment, id: number): Promise<StrategyData> {
  const s = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "getStrategy", args: [BigInt(id)] });
  return {
    id,
    smith: s.smith,
    parent: BigInt(s.parent),
    forgedAt: BigInt(s.forgedAt),
    retired: s.retired,
    isCopy: s.isCopy,
    hallmark: s.hallmark,
    config: { ...s.config },
    baseLower: s.baseLower,
    baseUpper: s.baseUpper,
    limitLower: s.limitLower,
    limitUpper: s.limitUpper,
    floorLiquidity: s.floorLiquidity,
    baseLiquidity: s.baseLiquidity,
    limitLiquidity: s.limitLiquidity,
    lastRebalance: BigInt(s.lastRebalance),
    idle0: s.idle0,
    idle1: s.idle1,
    budget0: s.budget0,
    budget1: s.budget1,
    totalShares: s.totalShares,
  };
}

export async function loadAllStrategies(client: PublicClient, d: Deployment): Promise<StrategyData[]> {
  const count = Number(await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "strategyCount" }));
  return Promise.all(Array.from({ length: count }, (_, i) => loadStrategy(client, d, i + 1)));
}

export async function loadAccount(client: PublicClient, d: Deployment, id: number, who: Address): Promise<AccountData> {
  const a = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "getAccount", args: [BigInt(id), who] });
  return { ...a, lastDepositBlock: BigInt(a.lastDepositBlock) };
}

/** `age` is staleness in millionths of a heartbeat: up to 1e6 is fresh, up to 2e6 the royalty may still use it. */
export async function loadOracle(client: PublicClient, d: Deployment): Promise<{ priceX96: bigint; age: bigint } | null> {
  try {
    const [priceX96, age] = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "oraclePrice" });
    // The vault returns price 0 (and a maximal age) rather than reverting when a feed is broken.
    if (priceX96 === 0n) return null;
    return { priceX96, age };
  } catch {
    return null;
  }
}

/** The hook's current fees in millionths: `sell` for selling ETH (bid), `buy` for buying it (ask). Null if unreadable. */
export async function loadFees(client: PublicClient, d: Deployment): Promise<{ sell: number; buy: number } | null> {
  try {
    const [sell, buy] = await client.readContract({ address: d.hook, abi: hookAbi, functionName: "getFee" });
    return { sell: Number(sell), buy: Number(buy) };
  } catch {
    return null;
  }
}

const managerAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

/** The pool's current sqrt price, read from the PoolManager's storage (slot 6 holds the pools mapping). Null if unreadable. */
export async function loadPoolSqrtPrice(client: PublicClient, d: Deployment): Promise<bigint | null> {
  try {
    const key = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "poolKey" });
    const poolId = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    const slot = keccak256(concatHex([poolId, pad(toHex(6), { size: 32 })]));
    const raw = await client.readContract({ address: d.poolManager, abi: managerAbi, functionName: "extsload", args: [slot] });
    const sqrt = BigInt(raw) & ((1n << 160n) - 1n);
    return sqrt > 0n ? sqrt : null;
  } catch {
    return null;
  }
}

export type RecordEntry =
  | { kind: "forged"; block: bigint; logIndex: number; time: number; smith: Address; isCopy: boolean; parent: bigint }
  | { kind: "deposit"; block: bigint; logIndex: number; time: number; account: Address; shares: bigint; amount0: bigint; amount1: bigint }
  | {
      kind: "withdrawal";
      block: bigint;
      logIndex: number;
      time: number;
      account: Address;
      shares: bigint;
      payout0: bigint;
      payout1: bigint;
      royalty0: bigint;
      royalty1: bigint;
      resultVsHold: bigint;
      priceX96: bigint;
    }
  | {
      kind: "rebalance";
      block: bigint;
      logIndex: number;
      time: number;
      caller: Address;
      baseLower: number;
      baseUpper: number;
      reward0: bigint;
      reward1: bigint;
    }
  | { kind: "fees"; block: bigint; logIndex: number; time: number; fee0: bigint; fee1: bigint; toBudget0: bigint; toBudget1: bigint };

const forgedEvent = getAbiItem({ abi: vaultAbi, name: "StrategyForged" });
const depositedEvent = getAbiItem({ abi: vaultAbi, name: "Deposited" });
const withdrawnEvent = getAbiItem({ abi: vaultAbi, name: "Withdrawn" });
const rebalancedEvent = getAbiItem({ abi: vaultAbi, name: "Rebalanced" });
const feesEvent = getAbiItem({ abi: vaultAbi, name: "FeesCollected" });

/**
 * What each strategy's depositors made against holding, summed over every withdrawal: one log query for all
 * strategies, grouped by id, so the register does not read a full history per row.
 */
export async function loadResults(client: PublicClient, d: Deployment): Promise<Map<number, { withdrawals: number; resultVsHold: number }>> {
  const logs = await client.getLogs({ address: d.vault, fromBlock: BigInt(d.deployBlock ?? 0), toBlock: "latest", event: withdrawnEvent });
  const out = new Map<number, { withdrawals: number; resultVsHold: number }>();
  for (const l of logs) {
    const id = Number(l.args.strategyId);
    const cur = out.get(id) ?? { withdrawals: 0, resultVsHold: 0 };
    cur.withdrawals++;
    cur.resultVsHold += Number(l.args.resultVsHold ?? 0n);
    out.set(id, cur);
  }
  return out;
}

/** Every event of one strategy, oldest first, with block timestamps. */
export async function loadRecord(client: PublicClient, d: Deployment, id: number): Promise<RecordEntry[]> {
  const base = { address: d.vault, fromBlock: BigInt(d.deployBlock ?? 0), toBlock: "latest" as const };
  const args = { strategyId: BigInt(id) };
  const [forged, deposits, withdrawals, rebalances, fees] = await Promise.all([
    client.getLogs({ ...base, event: forgedEvent, args }),
    client.getLogs({ ...base, event: depositedEvent, args }),
    client.getLogs({ ...base, event: withdrawnEvent, args }),
    client.getLogs({ ...base, event: rebalancedEvent, args }),
    client.getLogs({ ...base, event: feesEvent, args }),
  ]);
  const blocks = new Set<bigint>();
  for (const l of [...forged, ...deposits, ...withdrawals, ...rebalances, ...fees]) blocks.add(l.blockNumber);
  const times = new Map<bigint, number>();
  await Promise.all(
    [...blocks].map(async (b) => {
      const blk = await client.getBlock({ blockNumber: b });
      times.set(b, Number(blk.timestamp));
    }),
  );
  const pos = (l: { blockNumber: bigint; logIndex: number }) => ({
    block: l.blockNumber,
    logIndex: l.logIndex,
    time: times.get(l.blockNumber) ?? 0,
  });
  const out: RecordEntry[] = [];
  for (const l of forged)
    out.push({ kind: "forged", ...pos(l), smith: l.args.smith!, isCopy: l.args.isCopy!, parent: l.args.parent! });
  for (const l of deposits)
    out.push({
      kind: "deposit",
      ...pos(l),
      account: l.args.account!,
      shares: l.args.shares!,
      amount0: l.args.amount0!,
      amount1: l.args.amount1!,
    });
  for (const l of withdrawals)
    out.push({
      kind: "withdrawal",
      ...pos(l),
      account: l.args.account!,
      shares: l.args.shares!,
      payout0: l.args.payout0!,
      payout1: l.args.payout1!,
      royalty0: l.args.royalty0!,
      royalty1: l.args.royalty1!,
      resultVsHold: l.args.resultVsHold!,
      priceX96: l.args.priceX96!,
    });
  for (const l of rebalances)
    out.push({
      kind: "rebalance",
      ...pos(l),
      caller: l.args.caller!,
      baseLower: l.args.baseLower!,
      baseUpper: l.args.baseUpper!,
      reward0: l.args.reward0!,
      reward1: l.args.reward1!,
    });
  for (const l of fees)
    out.push({
      kind: "fees",
      ...pos(l),
      fee0: l.args.fee0!,
      fee1: l.args.fee1!,
      toBudget0: l.args.toBudget0!,
      toBudget1: l.args.toBudget1!,
    });
  out.sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
  return out;
}
