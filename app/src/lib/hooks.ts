"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { erc20Abi } from "viem";
import { useBalance, usePublicClient, useReadContract } from "wagmi";
import { useWallet } from "./wallet";
import { useTx } from "./tx-provider.tsx";
import type { Address, PublicClient } from "viem";
import { defaultChainId, deployments, type Deployment } from "./chains";
import { usePreferredChain } from "./preferred-chain.ts";
import {
  loadFees,
  loadAccount,
  loadOracle,
  loadPoolSqrtPrice,
  loadFeedUpdatedAt,
  loadPricesAt,
  loadZapPools,
  loadBlockTimes,
  loadSwapRebalances,
} from "./chain-data";
import { latestRebalances, toMove, type Move } from "./moves.ts";
import { priceFromX96, sqrtFromPriceX96 } from "./liquidity.ts";
import { insideBand } from "./band.ts";
import { looksPushed } from "./pushed.ts";
import { FRESH_AGE, ROYALTY_GRACE_AGE } from "./oracle.ts";
import { loadLatest, loadReplay } from "./replay.ts";
import { replayFor, type ReplaySummary } from "./replay-match.ts";
import { positionOf, type Position } from "./position.ts";
import { strategyAssets } from "./liquidity.ts";
import { accountKey, loadWorld, type World } from "./world.ts";
import { creatorRows, displayName, nameLabels, originalOf, type CreatorRank, type StrategyView } from "./stats.ts";
import type { ConfigData } from "./types.ts";

/** The chain the app reads from: the wallet's chain when Poolsmith is deployed there, otherwise the default. */
export function useDeployment() {
  const { chainId: walletChain, isConnected } = useWallet();
  const supported = walletChain !== undefined && deployments[walletChain] !== undefined;
  const picked = usePreferredChain();
  const chainId = supported ? walletChain! : picked !== undefined && deployments[picked] ? picked : defaultChainId;
  const deployment = deployments[chainId] as Deployment | undefined;
  const client = usePublicClient({ chainId }) as PublicClient | undefined;
  return { chainId, deployment, client, isConnected, wrongChain: isConnected && !supported };
}

type Ctx = { chainId: number; deployment: Deployment; client: PublicClient };

function useCtx(): Ctx | null {
  const { chainId, deployment, client } = useDeployment();
  return deployment && client ? { chainId, deployment, client } : null;
}

/** How often the app rereads chain state, in milliseconds. */
export const REFRESH_MS = 15_000;

/** The shorter of the vault's two feed heartbeats, in seconds; fixed at deployment, so read once. */
export function useFeedHeartbeat(): number | undefined {
  const ctx = useCtx();
  const q = useQuery({
    queryKey: ["heartbeat", ctx?.chainId],
    enabled: !!ctx,
    staleTime: Infinity,
    queryFn: async () => {
      const { vaultAbi } = await import("@poolsmith/abi");
      const [eth, usdc] = await Promise.all(
        (["ETH_USD_HEARTBEAT", "USDC_USD_HEARTBEAT"] as const).map((functionName) =>
          ctx!.client.readContract({ address: ctx!.deployment.vault, abi: vaultAbi, functionName }),
        ),
      );
      return Number(eth < usdc ? eth : usdc);
    },
  });
  return q.data;
}

export function useAccountIn(id: number, who: Address | undefined) {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["account", ctx?.chainId, id, who],
    enabled: !!ctx && !!who,
    refetchInterval: REFRESH_MS,
    queryFn: () => loadAccount(ctx!.client, ctx!.deployment, id, who!),
  });
}

export type Market = {
  /** USDC raw units per wei: the oracle's, or the pool's own when the oracle has no reading. */
  price: number;
  priceX96: bigint;
  /** False when the oracle returned nothing usable; values are then not priced at the oracle. */
  hasOracle: boolean;
  /** sqrt of the pool price, falling back to the oracle's when the pool cannot be read. */
  sqrtPool: number;
  /** Staleness in millionths of a heartbeat (1e6 = one heartbeat); Infinity with no reading. */
  staleness: number;
  /** True when the pool price is further from a fresh oracle price than the oracle can lag plus the pool's fees. */
  poolLooksPushed: boolean;
  /** Pool price relative to the oracle price, minus one; null when either is missing. */
  poolGap: number | null;
  /** Whether the vault would accept a forge at this pool price (its exact check); null when the pool, fees or oracle cannot be read. */
  forgeOpen: boolean | null;
};



/** Oracle price and pool price together, so withdrawals can still be estimated when the oracle has no reading. */
export function useMarket() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["market", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: REFRESH_MS,
    queryFn: async (): Promise<Market | null> => {
      const [oracle, pool, fees] = await Promise.all([
        loadOracle(ctx!.client, ctx!.deployment),
        loadPoolSqrtPrice(ctx!.client, ctx!.deployment),
        loadFees(ctx!.client, ctx!.deployment),
      ]);
      if (oracle) {
        const price = priceFromX96(oracle.priceX96);
        const sqrtPool = pool ? Number(pool) / 2 ** 96 : sqrtFromPriceX96(oracle.priceX96);
        const fresh = Number(oracle.age) <= FRESH_AGE;
        return {
          price,
          priceX96: oracle.priceX96,
          hasOracle: true,
          sqrtPool,
          staleness: Number(oracle.age),
          poolGap: pool ? (sqrtPool * sqrtPool) / price - 1 : null,
          poolLooksPushed: !!pool && fresh && looksPushed(sqrtPool * sqrtPool, price, fees),
          forgeOpen: pool && fees ? insideBand(pool, oracle.priceX96, fees) : null,
        };
      }
      if (!pool) return null;
      const sqrt = Number(pool) / 2 ** 96;
      return {
        price: sqrt * sqrt,
        priceX96: 0n,
        hasOracle: false,
        sqrtPool: sqrt,
        staleness: Infinity,
        poolGap: null,
        poolLooksPushed: false,
        forgeOpen: null,
      };
    },
  });
}

export function useFirstWithHallmark(hallmark: `0x${string}` | undefined) {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["first", ctx?.chainId, hallmark],
    enabled: !!ctx && !!hallmark,
    queryFn: async () => {
      const { vaultAbi } = await import("@poolsmith/abi");
      return ctx!.client.readContract({
        address: ctx!.deployment.vault,
        abi: vaultAbi,
        functionName: "firstWithHallmark",
        args: [hallmark!],
      });
    },
  });
}

/** The registry: every strategy's headline numbers, from the vault's state and logs. */
export function useWorld() {
  const ctx = useCtx();
  const market = useMarket();
  return useQuery({
    queryKey: ["world", ctx?.chainId],
    enabled: !!ctx && !!market.data,
    refetchInterval: REFRESH_MS,
    queryFn: () => loadWorld(ctx!.client, ctx!.deployment, ctx!.chainId, market.data!),
  });
}

/** A strategy's live record per $1,000 since launch and its hourly history; undefined until the world has loaded. */
export function useRecord(id: number) {
  return useWorld().data?.records.get(id);
}

/** A strategy's latest moves, newest first, with when each happened and whether a swap or a `poke` made it. */
export function useMoves(id: number) {
  const ctx = useCtx();
  const world = useWorld();
  const latest = useMemo(() => latestRebalances(world.data?.rebalances ?? [], id), [world.data, id]);
  return useQuery({
    queryKey: ["moves", ctx?.chainId, id, latest.map((l) => `${l.tx}:${l.logIndex}`).join()],
    enabled: !!ctx && !!world.data,
    queryFn: async (): Promise<Move[]> => {
      const [times, inSwap] = await Promise.all([
        loadBlockTimes(ctx!.client, ctx!.chainId, latest.map((l) => l.block)),
        loadSwapRebalances(ctx!.client, ctx!.deployment, ctx!.chainId, latest),
      ]);
      return latest.map((l) => toMove(l, times.get(l.block) ?? null, inSwap.has(`${l.tx}:${l.logIndex}`)));
    },
  });
}

/** When the ETH/USD feed last updated, in unix seconds. */
export function useFeedUpdatedAt() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["feed", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: 30_000,
    queryFn: () => loadFeedUpdatedAt(ctx!.client, ctx!.deployment),
  });
}

/** The latest replayed week and its settings. Absent (null data) when no replay results were built. */
export function useReplay() {
  return useQuery({
    queryKey: ["replay"],
    staleTime: Infinity,
    queryFn: async () => {
      const week = await loadLatest();
      if (!week) return null;
      return { week, ...(await loadReplay(week)) };
    },
  });
}

/** Replay figures for a strategy whose rules are exactly those that were replayed. */
export function useReplayFor(config: ConfigData | undefined): ReplaySummary | null {
  const replay = useReplay();
  if (!config || !replay.data) return null;
  return replayFor(config, replay.data.data, replay.data.settings);
}

/** The connected wallet's positions across strategies, priced at the oracle. */
export function usePositions(address: Address | undefined) {
  const ctx = useCtx();
  const world = useWorld();
  const market = useMarket();
  const w: World | undefined = world.data;
  return useQuery({
    queryKey: ["positions", ctx?.chainId, address, world.dataUpdatedAt, market.dataUpdatedAt],
    enabled: !!ctx && !!address && !!w && !!market.data,
    queryFn: async () => {
      const m = market.data!;
      const out = new Map<number, Position>();
      const mine = w!.views.filter((v) => w!.holders.get(accountKey(v.id, address!))?.data.shares);
      await Promise.all(
        mine.map(async (v) => {
          const key = accountKey(v.id, address!);
          const deps = w!.deposits.get(key) ?? [];
          const prices = await loadPricesAt(ctx!.client, ctx!.deployment, ctx!.chainId, deps.map((d) => d.block), m.price);
          const pos = positionOf(
            v.strategy,
            w!.holders.get(key)!.data,
            strategyAssets(v.strategy, m.sqrtPool),
            m.price,
            deps.map((d) => ({ amount0: Number(d.amount0), amount1: Number(d.amount1), price: prices.get(d.block) ?? m.price })),
            m.staleness > ROYALTY_GRACE_AGE,
          );
          if (pos) out.set(v.id, pos);
        }),
      );
      return out;
    },
  });
}

/** How much USDC the zapper may already pull from the wallet. */
export function useZapperAllowance() {
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  return useReadContract({
    address: deployment?.usdc,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && deployment ? [address, deployment.zapper] : undefined,
    chainId,
    query: { enabled: !!address && !!deployment, refetchInterval: REFRESH_MS },
  });
}

/** The connected wallet's ETH and USDC balances on the app's chain, in raw units. */
export function useBalances() {
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  const eth = useBalance({ address, chainId, query: { refetchInterval: REFRESH_MS } });
  const usdc = useReadContract({
    address: deployment?.usdc,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId,
    query: { enabled: !!address && !!deployment, refetchInterval: REFRESH_MS },
  });
  return { eth: eth.data?.value, usdc: usdc.data as bigint | undefined };
}

/** The two pools a single-token deposit swaps through, with the fee the hook charges now. Null data when unreadable. */
export function useZapPools() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["zapPools", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: REFRESH_MS,
    queryFn: () => loadZapPools(ctx!.client, ctx!.deployment),
  });
}

/** How much USDC the vault may already pull from the wallet. */
export function useUsdcAllowance() {
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  return useReadContract({
    address: deployment?.usdc,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && deployment ? [address, deployment.vault] : undefined,
    chainId,
    query: { enabled: !!address && !!deployment, refetchInterval: REFRESH_MS },
  });
}

/**
 * Whether the connected wallet batches calls atomically (EIP-5792): undefined while it is being asked, so a page does not
 * show the two-step form first and then switch. A failed ask counts as "no" but is asked again after a few minutes.
 */
export function useCanBatch(): boolean | undefined {
  const { address } = useWallet();
  const { chainId } = useDeployment();
  const { canBatch } = useTx();
  return useQuery({
    queryKey: ["batch", chainId, address],
    enabled: !!address,
    staleTime: 5 * 60_000,
    queryFn: () => canBatch(chainId),
  }).data;
}

/** Dollars per ETH at the oracle (or pool) price, or null before it is read. */
export function useEthUsd(): number | null {
  const m = useMarket();
  return m.data ? m.data.price * 1e12 : null;
}

/** Names and copy labels for the strategies in the registry. */
export function useRegistry() {
  const views = useWorld().data?.views;
  return useMemo(() => {
    const list = views ?? [];
    const labels = nameLabels(list);
    return {
      label: (v: StrategyView) => labels.get(v.id) ?? `${displayName(v.name)} #${v.id}`,
      /** How many other strategies copy this one's rules. */
      copiesOf: (v: StrategyView) => list.filter((o) => o.id !== v.id && o.hallmark.toLowerCase() === v.hallmark.toLowerCase()).length,
      /** The name as shown, without the id, for places that set the id apart. */
      name: (v: StrategyView) => displayName(v.name),
      /** Whether another strategy shows the same name, so the id must come with it. */
      ambiguous: (v: StrategyView) => list.some((o) => o.id !== v.id && displayName(o.name) === displayName(v.name)),
      /** The strategy this one copies, when it is a copy, with its display name. */
      original: (v: StrategyView) => {
        const o = originalOf(list, v);
        return o ? { id: o.id, name: displayName(o.name), label: labels.get(o.id) ?? `${displayName(o.name)} #${o.id}` } : undefined;
      },
    };
  }, [views]);
}

/** Every creator's rank, computed once per loaded world and shared by every portrait on the page. */
const rankMaps = new WeakMap<World, Map<string, CreatorRank>>();
function ranksOf(w: World): Map<string, CreatorRank> {
  let m = rankMaps.get(w);
  if (!m) {
    m = new Map(creatorRows(w.views, w.now).map((c) => [c.address.toLowerCase(), c.rank]));
    rankMaps.set(w, m);
  }
  return m;
}

/** A creator's rank from the strategies already loaded, or null for an address that has forged nothing. */
export function useCreatorRank(address: string | undefined): CreatorRank | null {
  const world = useWorld();
  if (!address || !world.data) return null;
  return ranksOf(world.data).get(address.toLowerCase()) ?? null;
}
