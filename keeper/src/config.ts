// Settings shared by the indexer, the HTTP server and the keeper: which chain and vault, where to start.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { anvil, unichainSepolia } from "viem/chains";
import { BaseError, createPublicClient, http, isAddress, type Address, type Chain } from "viem";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const DEFAULT_RPC = "https://sepolia.unichain.org";
/** The public RPC refuses eth_getLogs ranges wider than 1000 blocks. */
export const MAX_LOG_RANGE = 1000n;

export type Config = {
  rpc: string;
  chain: Chain;
  vault: Address;
  /** The PoolAligner the opt-in aligner calls: ALIGNER, else the deployment file's poolAligner. */
  aligner?: Address;
  startBlock: bigint;
  port: number;
  pollMs: number;
  dataFile: string;
};

const files: Record<number, string> = { [anvil.id]: "local.json", [unichainSepolia.id]: "unichain-sepolia.json" };
const broadcasts: Record<number, string> = { [anvil.id]: "LocalDemo.s.sol", [unichainSepolia.id]: "Deploy.s.sol" };
const chains: Record<number, Chain> = { [anvil.id]: anvil, [unichainSepolia.id]: unichainSepolia };

export async function loadConfig(): Promise<Config> {
  const rpc = process.env.RPC_URL ?? DEFAULT_RPC;
  const chainId = await createPublicClient({ transport: http(rpc) }).getChainId();
  const chain = chains[chainId];
  if (!chain) throw new Error(`unsupported chain ${chainId}; expected anvil (31337) or Unichain Sepolia (1301)`);

  const deployment = readDeployment(chainId);
  const vault = (process.env.VAULT ?? deployment?.vault) as Address | undefined;
  if (!vault) throw new Error(`no vault: set VAULT, or add deployments/${files[chainId]}`);
  const start = process.env.START_BLOCK ?? deployment?.deployBlock ?? deployBlockFromBroadcast(chainId, vault);
  if (start === undefined) throw new Error("no start block: set START_BLOCK to the block the vault was deployed in");

  return {
    rpc,
    chain,
    vault,
    aligner: alignerAddress(process.env.ALIGNER ?? deployment?.poolAligner),
    startBlock: BigInt(start),
    port: Number(process.env.PORT ?? 8787),
    pollMs: Number(process.env.POLL_MS ?? 4000),
    dataFile: join(root, "keeper", "data", `index-${chainId}-${vault.toLowerCase()}.json`),
  };
}

function readDeployment(chainId: number): { vault?: Address; poolAligner?: Address; deployBlock?: number } | undefined {
  const p = join(root, "deployments", files[chainId]);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined;
}

/** The vault's deploy block from Foundry's broadcast record, the same source the app's prepare-data script uses. */
function deployBlockFromBroadcast(chainId: number, vault: Address): number | undefined {
  const p = join(root, "broadcast", broadcasts[chainId], String(chainId), "run-latest.json");
  if (!existsSync(p)) return undefined;
  const rec = JSON.parse(readFileSync(p, "utf8"));
  const tx = rec.transactions?.find((t: { contractAddress?: string }) => t.contractAddress?.toLowerCase() === vault.toLowerCase());
  const receipt = rec.receipts?.find((r: { transactionHash: string }) => r.transactionHash === tx?.hash);
  return receipt?.blockNumber ? Number(BigInt(receipt.blockNumber)) : undefined;
}

export function log(message: string) {
  console.log(`${new Date().toISOString()} ${message}`);
}

/**
 * A failure in a few words for the log: viem's short message (its full one includes the RPC URL, which can carry an
 * API key), else the error's own message.
 */
export function shortMessage(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : "unknown error";
}

/** The PoolAligner address, checked so a typo fails at startup rather than as an RPC error mid-run. */
function alignerAddress(raw: string | undefined): Address | undefined {
  if (raw === undefined) return undefined;
  if (!isAddress(raw)) throw new Error(`ALIGNER is not an address: ${raw}`);
  return raw;
}
