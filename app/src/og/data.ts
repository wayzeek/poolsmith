import { unstable_cache } from "next/cache";
import { createPublicClient, http, type PublicClient } from "viem";
import { unichainSepolia } from "viem/chains";
import generated from "@/generated/deployments.json";
import type { Deployment } from "@/lib/chains";
import { loadOracle, loadPoolSqrtPrice } from "@/lib/chain-data";
import { priceFromX96, sqrtFromPriceX96 } from "@/lib/liquidity";
import { loadWorld } from "@/lib/world";
import { creatorRows, type CreatorRank } from "@/lib/stats";

/** The chain the public site shows: Unichain Sepolia, the only live deployment. */
const CHAIN_ID = 1301;

export type ShareStrategy = {
  id: number;
  name: string;
  hallmark: string;
  halfWidth: number;
  floorShareE6: number;
  royaltyE6: number;
  /** The live record against holding since launch, in percent, or null before it has one. */
  recordPct: number | null;
  launchedAt: number;
  smith: string;
  tvl: number;
  depositors: number;
};
export type ShareSmith = { address: string; rank: CreatorRank; forged: number; depositors: number };
export type ShareData = { now: number; strategies: ShareStrategy[]; smiths: ShareSmith[]; tvl: number };

/** Every figure the share cards and page titles use, as plain JSON so it can be cached between requests. */
async function read(): Promise<ShareData> {
  const d = (generated as Record<string, Deployment>)[String(CHAIN_ID)];
  if (!d) throw new Error("no deployment");
  // Typed as the app's generic client: the chain-specific block type is wider than the loaders need.
  const client = createPublicClient({ chain: unichainSepolia, transport: http() }) as unknown as PublicClient;
  const [oracle, pool] = await Promise.all([loadOracle(client, d), loadPoolSqrtPrice(client, d)]);
  if (!oracle) throw new Error("no oracle");
  const market = {
    price: priceFromX96(oracle.priceX96),
    sqrtPool: pool ? Number(pool) / 2 ** 96 : sqrtFromPriceX96(oracle.priceX96),
    staleness: Number(oracle.age),
  };
  const world = await loadWorld(client, d, CHAIN_ID, market);
  const strategies = world.views.map((v) => ({
    id: v.id,
    name: v.name,
    hallmark: v.hallmark,
    halfWidth: v.strategy.config.halfWidth,
    floorShareE6: v.strategy.config.floorShareE6,
    royaltyE6: v.strategy.config.royaltyE6,
    recordPct: v.recordPct,
    launchedAt: v.launchedAt,
    smith: v.smith,
    tvl: v.tvl,
    depositors: v.depositors,
  }));
  const smiths = creatorRows(world.views, world.now).map((r) => ({
    address: r.address,
    rank: r.rank,
    forged: r.strategies.length,
    depositors: r.strategies.reduce((n, v) => n + v.depositors, 0),
  }));
  return { now: world.now, strategies, smiths, tvl: strategies.reduce((n, s) => n + s.tvl, 0) };
}

const cached = unstable_cache(read, ["share-data", String(CHAIN_ID)], { revalidate: 300 });

/**
 * The share data, or null when the chain is slow or down: a link preview has a few seconds at most, so a card falls
 * back to its plain version rather than waiting. A failed read is not cached, so the next request tries again.
 */
export async function shareData(timeoutMs = 4000): Promise<ShareData | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([cached(), new Promise<null>((r) => (timer = setTimeout(() => r(null), timeoutMs)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
