import { defineChain, type Address } from "viem";
import { unichainSepolia } from "viem/chains";
import { createConfig, http, injected } from "wagmi";
import generated from "../generated/deployments.json";

export type Deployment = {
  vault: Address;
  hook: Address;
  zapper: Address;
  usdc: Address;
  poolManager: Address;
  swapRouter?: Address;
  /** Poolsmith's own wallets on this chain, by address, with the name the activity list shows (the keeper, the testnet
   * trader); from deployments/labels-<chain>.json, merged in by prepare-data. */
  wallets?: Record<string, string>;
  /** The PoolAligner the keeper trades through to keep the pools near the oracle price, if the deployment file records it. */
  poolAligner?: Address;
  ethUsdFeed?: Address;
  usdcUsdFeed?: Address;
  /** Block the vault was deployed in, if the deployment file records it; log queries start there. */
  deployBlock?: number;
};

export const localChain = defineChain({
  id: 31337,
  name: "Local anvil",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_LOCAL_RPC ?? "http://127.0.0.1:8545"] } },
});

export const allChains = [localChain, unichainSepolia] as const;

/** Deployments by chain id; a chain without a deployment file is simply absent. */
export const deployments: Record<number, Deployment | undefined> = generated as Record<number, Deployment>;

export const deployedChains = allChains.filter((c) => deployments[c.id]);

const preferred = Number(process.env.NEXT_PUBLIC_DEFAULT_CHAIN ?? 0);
/** NEXT_PUBLIC_DEFAULT_CHAIN when it has a deployment, otherwise the public testnet once deployed, otherwise local. */
export const defaultChainId: number =
  (deployments[preferred] && preferred) ||
  (deployments[unichainSepolia.id] ? unichainSepolia.id : deployedChains[0]?.id) ||
  unichainSepolia.id;

export const wagmiConfig = createConfig({
  chains: allChains,
  connectors: [injected()],
  transports: {
    [localChain.id]: http(undefined, { batch: true }),
    [unichainSepolia.id]: http(undefined, { batch: true }),
  },
  ssr: true,
});

export const chainById = (id: number) => allChains.find((c) => c.id === id);

/** Block explorer base URL for a chain, or undefined for chains that have none (the local anvil). */
export const explorerOf = (id: number): string | undefined => chainById(id)?.blockExplorers?.default.url;

/** Poolsmith's own wallets and contracts by name (the names live in the deployment file), or null for anyone else. */
export function addressName(deployment: Deployment | undefined, address: string | undefined): string | null {
  if (!address || !deployment) return null;
  const k = address.toLowerCase();
  const wallet = Object.entries(deployment.wallets ?? {}).find(([a]) => a.toLowerCase() === k)?.[1];
  return wallet ?? (k === deployment.poolAligner?.toLowerCase() ? "Price aligner" : k === deployment.zapper.toLowerCase() ? "Zapper" : null);
}
