import { parseAbi, parseEventLogs, type Address, type Hex, type Log, type PublicClient } from "viem";
import { keccak256, encodeAbiParameters, concatHex, pad, toHex } from "viem";
import { hookAbi, vaultAbi, zapperAbi } from "@poolsmith/abi";
import type { Deployment } from "./chains";
import type { AccountData, StrategyData } from "./types.ts";
import type { ZapPools } from "./zap.ts";
import { parseSnapshotRows, type SnapshotPoint } from "./record.ts";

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

const managerAbi = parseAbi([
  "function extsload(bytes32 slot) view returns (bytes32)",
  "function extsload(bytes32 startSlot, uint256 nSlots) view returns (bytes32[])",
]);

type PoolKeyData = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** The slot a v4 pool's state starts at in the PoolManager's storage (slot 6 holds the pools mapping). */
function poolStateSlot(key: PoolKeyData): Hex {
  return keccak256(concatHex([poolIdOf(key), pad(toHex(6), { size: 32 })]));
}

/** A v4 pool's id: the hash of its key. */
function poolIdOf(key: PoolKeyData): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

/** The pool's current sqrt price, read from the PoolManager's storage (slot 6 holds the pools mapping). Null if unreadable. */
export async function loadPoolSqrtPrice(client: PublicClient, d: Deployment): Promise<bigint | null> {
  try {
    const key = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "poolKey" });
    const raw = await client.readContract({ address: d.poolManager, abi: managerAbi, functionName: "extsload", args: [poolStateSlot(key)] });
    const sqrt = BigInt(raw as Hex) & ((1n << 160n) - 1n);
    return sqrt > 0n ? sqrt : null;
  } catch {
    return null;
  }
}

/** A pool's sqrt price and the liquidity active at it, as plain numbers; null when the pool is not initialised or unreadable. */
async function loadPoolState(client: PublicClient, d: Deployment, key: PoolKeyData): Promise<{ sqrt: number; liquidity: number } | null> {
  try {
    // Slot 0 packs the price; the active liquidity is the fourth slot of the pool's state.
    const words = (await client.readContract({
      address: d.poolManager,
      abi: managerAbi,
      functionName: "extsload",
      args: [poolStateSlot(key), 4n] as never,
    })) as readonly Hex[];
    const sqrtX96 = BigInt(words[0]) & ((1n << 160n) - 1n);
    if (sqrtX96 === 0n) return null;
    return { sqrt: Number(sqrtX96) / 2 ** 96, liquidity: Number(BigInt(words[3]) & ((1n << 128n) - 1n)) };
  } catch {
    return null;
  }
}

/** Both pools a single-token deposit swaps through, and the fee the Poolsmith hook charges now. Null when Poolsmith's own pool or the fee cannot be read. */
export async function loadZapPools(client: PublicClient, d: Deployment): Promise<ZapPools | null> {
  try {
    const [inKey, outKey, fees] = await Promise.all([
      client.readContract({ address: d.vault, abi: vaultAbi, functionName: "poolKey" }),
      client.readContract({ address: d.zapper, abi: zapperAbi, functionName: "outsideKey" }),
      loadFees(client, d),
    ]);
    const [inPool, outside] = await Promise.all([loadPoolState(client, d, inKey), loadPoolState(client, d, outKey)]);
    if (!inPool || !fees) return null;
    return { inPool, fees, outside: outside ? { ...outside, fee: Number(outKey.fee) } : null };
  } catch {
    return null;
  }
}

const feedAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256 updatedAt, uint80)"]);

/** Unix time the ETH/USD feed last updated, or null when the deployment has no feed address or it cannot be read. */
export async function loadFeedUpdatedAt(client: PublicClient, d: Deployment): Promise<number | null> {
  if (!d.ethUsdFeed) return null;
  try {
    const r = await client.readContract({ address: d.ethUsdFeed, abi: feedAbi, functionName: "latestRoundData" });
    return Number(r[3]);
  } catch {
    return null;
  }
}

const blockTimes = new Map<string, number>();

/** Timestamps of blocks, remembered because a block never changes. */
export async function loadBlockTimes(client: PublicClient, chainId: number, blocks: bigint[]): Promise<Map<bigint, number>> {
  const out = new Map<bigint, number>();
  const missing: bigint[] = [];
  for (const b of new Set(blocks)) {
    const hit = blockTimes.get(`${chainId}:${b}`);
    if (hit !== undefined) out.set(b, hit);
    else missing.push(b);
  }
  await Promise.all(
    missing.map(async (b) => {
      const blk = await client.getBlock({ blockNumber: b });
      blockTimes.set(`${chainId}:${b}`, Number(blk.timestamp));
      out.set(b, Number(blk.timestamp));
    }),
  );
  return out;
}

const depositPrices = new Map<string, number>();

/** The oracle price (USDC raw per wei) at the block of each deposit, falling back to `fallback` where the node has pruned that state. */
export async function loadPricesAt(client: PublicClient, d: Deployment, chainId: number, blocks: bigint[], fallback: number): Promise<Map<bigint, number>> {
  const out = new Map<bigint, number>();
  await Promise.all(
    [...new Set(blocks)].map(async (b) => {
      const key = `${chainId}:${b}`;
      const hit = depositPrices.get(key);
      if (hit !== undefined) return void out.set(b, hit);
      try {
        const [priceX96] = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "oraclePrice", blockNumber: b });
        if (priceX96 === 0n) throw new Error("no price");
        const p = Number(priceX96) / 2 ** 96;
        depositPrices.set(key, p);
        out.set(b, p);
      } catch {
        out.set(b, fallback);
      }
    }),
  );
  return out;
}

export type RebalanceLog = {
  strategyId: number;
  caller: Address;
  baseLower: number;
  baseUpper: number;
  /** ETH paid to the caller, in wei. */
  reward0: bigint;
  /** USDC paid to the caller, in its smallest unit. */
  reward1: bigint;
  block: bigint;
  logIndex: number;
  tx: Hex;
};

export type DepositLog = { strategyId: number; account: Address; shares: bigint; amount0: bigint; amount1: bigint; block: bigint; logIndex: number };

/** The public RPC refuses eth_getLogs ranges wider than 1000 blocks, so reads are cut into windows this size. */
const LOG_WINDOW = 1000n;
const LOG_PARALLEL = 6;

type RawLog = { blockNumber: bigint; logIndex: number; transactionHash: Hex; address: Address; topics: Hex[]; data: Hex };

const vaultLogCache = new Map<string, { scannedTo: bigint; logs: RawLog[] }>();
/** Blocks re-read behind the last scan, so a short reorg is overwritten rather than kept. */
const REORG_MARGIN = 10n;
/** How many blocks the indexer may trail the head before the app stops trusting it. */
const INDEXER_MAX_LAG = 300n;

/** Every log the vault emitted since its deployment, from the local indexer when NEXT_PUBLIC_INDEXER_URL is set. */
async function loadVaultLogs(client: PublicClient, d: Deployment): Promise<RawLog[]> {
  const indexer = process.env.NEXT_PUBLIC_INDEXER_URL;
  if (indexer) {
    try {
      return await loadIndexerLogs(indexer, client, d);
    } catch (e) {
      console.warn(`indexer at ${indexer} unavailable (${e instanceof Error ? e.message : e}); reading logs from the RPC`);
    }
  }
  return loadRpcLogs(client, d);
}

async function loadIndexerLogs(url: string, client: PublicClient, d: Deployment): Promise<RawLog[]> {
  // Five seconds, a third of the 15 s world refresh: an indexer that never answers falls back to the RPC in time.
  const res = await fetch(`${url.replace(/\/$/, "")}/logs`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: { vault: string; chainId: number; startBlock: number; scannedTo: number; logs: (Omit<RawLog, "blockNumber"> & { blockNumber: number })[] } = await res.json();
  if (body.vault.toLowerCase() !== d.vault.toLowerCase() || body.chainId !== client.chain?.id) throw new Error("it indexes another vault");
  if (body.startBlock > (d.deployBlock ?? 0)) throw new Error("it starts after the vault's deployment");
  // Still catching up: its history would look complete but end early.
  if ((await client.getBlockNumber()) - BigInt(body.scannedTo) > INDEXER_MAX_LAG) throw new Error("it is still catching up");
  return body.logs.map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber) }));
}

/** Direct RPC fallback: one address-only getLogs per 1000-block window, remembering what it has read so a refresh only reads the new blocks. */
async function loadRpcLogs(client: PublicClient, d: Deployment): Promise<RawLog[]> {
  const key = `${client.chain?.id}:${d.vault}`;
  const cached = vaultLogCache.get(key);
  const head = await client.getBlockNumber();
  const start = BigInt(d.deployBlock ?? 0);
  const from = cached ? (cached.scannedTo - REORG_MARGIN + 1n > start ? cached.scannedTo - REORG_MARGIN + 1n : start) : start;
  const windows: [bigint, bigint][] = [];
  for (let a = from; a <= head; a += LOG_WINDOW) windows.push([a, a + LOG_WINDOW - 1n > head ? head : a + LOG_WINDOW - 1n]);
  const fresh: RawLog[] = [];
  for (let i = 0; i < windows.length; i += LOG_PARALLEL) {
    const batch = await Promise.all(
      windows.slice(i, i + LOG_PARALLEL).map(([fromBlock, toBlock]) => client.getLogs({ address: d.vault, fromBlock, toBlock })),
    );
    for (const logs of batch) fresh.push(...(logs as unknown as RawLog[]));
  }
  const kept = (cached?.logs ?? []).filter((l) => l.blockNumber < from);
  const logs = [...kept, ...fresh];
  vaultLogCache.set(key, { scannedTo: head, logs });
  return logs;
}

/** Everything the registry needs from the vault's logs, in one pass for all strategies. */
export async function loadAllLogs(client: PublicClient, d: Deployment) {
  const parsed = parseEventLogs({ abi: vaultAbi, logs: (await loadVaultLogs(client, d)) as unknown as Log[] });
  const forged = parsed.filter((l) => l.eventName === "StrategyForged");
  const deposited = parsed.filter((l) => l.eventName === "Deposited");
  const withdrawn = parsed.filter((l) => l.eventName === "Withdrawn");
  const fees = parsed.filter((l) => l.eventName === "FeesCollected");
  const rebalanced = parsed.filter((l) => l.eventName === "Rebalanced");
  return {
    names: new Map(forged.map((l) => [Number(l.args.strategyId), l.args.name ?? ""] as const)),
    /** Each strategy's forge transaction, whose own rebalance places the first band rather than moving it. */
    forgeTx: new Map(forged.map((l) => [Number(l.args.strategyId), l.transactionHash] as const)),
    deposits: deposited.map(
      (l): DepositLog => ({
        strategyId: Number(l.args.strategyId),
        account: l.args.account!,
        shares: l.args.shares!,
        amount0: l.args.amount0!,
        amount1: l.args.amount1!,
        block: l.blockNumber,
        logIndex: l.logIndex,
      }),
    ),
    withdrawals: withdrawn.map((l) => ({
      strategyId: Number(l.args.strategyId),
      account: l.args.account!,
      shares: l.args.shares!,
      payout0: l.args.payout0!,
      payout1: l.args.payout1!,
      royalty0: l.args.royalty0!,
      royalty1: l.args.royalty1!,
      resultVsHold: l.args.resultVsHold!,
      priceX96: l.args.priceX96!,
      block: l.blockNumber,
      logIndex: l.logIndex,
    })),
    fees: fees.map((l) => ({ strategyId: Number(l.args.strategyId), fee0: l.args.fee0!, fee1: l.args.fee1!, block: l.blockNumber, logIndex: l.logIndex })),
    rebalances: rebalanced.map(
      (l): RebalanceLog => ({
        strategyId: Number(l.args.strategyId),
        caller: l.args.caller!,
        baseLower: l.args.baseLower!,
        baseUpper: l.args.baseUpper!,
        reward0: l.args.reward0!,
        reward1: l.args.reward1!,
        block: l.blockNumber,
        logIndex: l.logIndex,
        tx: l.transactionHash,
      }),
    ),
  };
}

/**
 * The keeper's hourly snapshots of every strategy, served next to the logs at NEXT_PUBLIC_INDEXER_URL. Without the
 * indexer, or when it fails or serves another vault, there are none and the record chart draws a straight line from
 * launch to now.
 */
export async function loadSnapshots(d: Deployment, chainId: number): Promise<SnapshotPoint[]> {
  const indexer = process.env.NEXT_PUBLIC_INDEXER_URL;
  if (!indexer) return [];
  try {
    // Same five-second limit as /logs, so a silent indexer cannot hold up the world for its history.
    const res = await fetch(`${indexer.replace(/\/$/, "")}/snapshots`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseSnapshotRows(await res.json(), d, chainId);
  } catch (e) {
    console.warn(`snapshots at ${indexer} unavailable (${e instanceof Error ? e.message : e}); the record chart draws a straight line`);
    return [];
  }
}


const swapEvent = parseAbi([
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
]);
/** Per transaction, the PoolManager swaps on Poolsmith's pool: where each sits in the receipt and who sent it. */
const swapsByTx = new Map<string, { logIndex: number; sender: string }[]>();

/**
 * Which rebalances a swap made on its way through the pool, keyed `${tx}:${logIndex}`. The PoolManager logs a swap before
 * it calls the hook, and the hook's in-swap rebalance names that swap's sender as its caller, so a rebalance is in a swap
 * when a swap on Poolsmith's pool by its caller comes before it in the same transaction. (The hook's `AutopilotSettled`
 * is no test: it is only logged when the swapper was paid.) Receipts are remembered because a mined transaction never
 * changes.
 */
export async function loadSwapRebalances(client: PublicClient, d: Deployment, chainId: number, logs: RebalanceLog[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (logs.length === 0) return out;
  const poolId = poolIdOf(await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "poolKey" }));
  await Promise.all(
    [...new Set(logs.map((l) => l.tx))].map(async (tx) => {
      const key = `${chainId}:${tx}`;
      if (!swapsByTx.has(key)) {
        const r = await client.getTransactionReceipt({ hash: tx });
        const swaps = parseEventLogs({ abi: swapEvent, logs: r.logs.filter((l) => l.address.toLowerCase() === d.poolManager.toLowerCase()) })
          .filter((l) => l.args.id.toLowerCase() === poolId.toLowerCase())
          .map((l) => ({ logIndex: l.logIndex, sender: l.args.sender.toLowerCase() }));
        swapsByTx.set(key, swaps);
      }
    }),
  );
  for (const l of logs) {
    const swaps = swapsByTx.get(`${chainId}:${l.tx}`) ?? [];
    if (swaps.some((s) => s.logIndex < l.logIndex && s.sender === l.caller.toLowerCase())) out.add(`${l.tx}:${l.logIndex}`);
  }
  return out;
}
