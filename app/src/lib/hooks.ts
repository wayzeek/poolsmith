"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount, usePublicClient } from "wagmi";
import type { Address, PublicClient } from "viem";
import { defaultChainId, deployments, type Deployment } from "./chains";
import { loadFees,
  loadAccount,
  loadAllStrategies,
  loadOracle,
  loadPoolSqrtPrice,
  loadResults,
  loadRecord,
  loadStrategy,
} from "./chain-data";
import { priceFromX96, sqrtFromPriceX96 } from "./liquidity.ts";
import { looksPushed } from "./pushed.ts";

/** The chain the app reads from: the wallet's chain when Poolsmith is deployed there, otherwise the default. */
export function useDeployment() {
  const { chainId: walletChain, isConnected } = useAccount();
  const supported = walletChain !== undefined && deployments[walletChain] !== undefined;
  const chainId = supported ? walletChain! : defaultChainId;
  const deployment = deployments[chainId] as Deployment | undefined;
  const client = usePublicClient({ chainId }) as PublicClient | undefined;
  return { chainId, deployment, client, isConnected, wrongChain: isConnected && !supported };
}

type Ctx = { chainId: number; deployment: Deployment; client: PublicClient };

function useCtx(): Ctx | null {
  const { chainId, deployment, client } = useDeployment();
  return deployment && client ? { chainId, deployment, client } : null;
}

export function useStrategies() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["strategies", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: 15_000,
    queryFn: () => loadAllStrategies(ctx!.client, ctx!.deployment),
  });
}

export function useStrategy(id: number) {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["strategy", ctx?.chainId, id],
    enabled: !!ctx && Number.isInteger(id) && id > 0,
    refetchInterval: 15_000,
    queryFn: () => loadStrategy(ctx!.client, ctx!.deployment, id),
  });
}

export function useAccountIn(id: number, who: Address | undefined) {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["account", ctx?.chainId, id, who],
    enabled: !!ctx && !!who,
    refetchInterval: 15_000,
    queryFn: () => loadAccount(ctx!.client, ctx!.deployment, id, who!),
  });
}

/** Result against holding per strategy id, from one query shared by every row of the register. */
export function useResults() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["results", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: 30_000,
    queryFn: () => loadResults(ctx!.client, ctx!.deployment),
  });
}

export function useRecord(id: number) {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["record", ctx?.chainId, id],
    enabled: !!ctx && Number.isInteger(id) && id > 0,
    refetchInterval: 20_000,
    queryFn: () => loadRecord(ctx!.client, ctx!.deployment, id),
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
};



/** Oracle price and pool price together, so withdrawals can still be estimated when the oracle has no reading. */
export function useMarket() {
  const ctx = useCtx();
  return useQuery({
    queryKey: ["market", ctx?.chainId],
    enabled: !!ctx,
    refetchInterval: 15_000,
    queryFn: async (): Promise<Market | null> => {
      const [oracle, pool, fees] = await Promise.all([
        loadOracle(ctx!.client, ctx!.deployment),
        loadPoolSqrtPrice(ctx!.client, ctx!.deployment),
        loadFees(ctx!.client, ctx!.deployment),
      ]);
      if (oracle) {
        const price = priceFromX96(oracle.priceX96);
        const sqrtPool = pool ? Number(pool) / 2 ** 96 : sqrtFromPriceX96(oracle.priceX96);
        const fresh = Number(oracle.age) <= 1_000_000;
        return {
          price,
          priceX96: oracle.priceX96,
          hasOracle: true,
          sqrtPool,
          staleness: Number(oracle.age),
          poolGap: pool ? (sqrtPool * sqrtPool) / price - 1 : null,
          poolLooksPushed: !!pool && fresh && looksPushed(sqrtPool * sqrtPool, price, fees),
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
