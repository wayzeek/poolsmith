// Poolsmith keeper: on every new block, simulates poke(id) for each strategy and sends the ones that would succeed.
// A poke only succeeds when the strategy's own rules, the oracle and the price band allow it, so simulating it is
// the whole check; the vault pays the caller from the strategy's keeper budget.
//
// Env: RPC_URL, PRIVATE_KEY (the keeper's account), VAULT (vault address).
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { anvil, unichainSepolia } from "viem/chains";
import { vaultAbi } from "@poolsmith/abi";

const rpc = required("RPC_URL");
const vault = required("VAULT") as Address;
const account = privateKeyToAccount(required("PRIVATE_KEY") as Hex);

// Reverts that mean "not allowed right now"; anything else is logged.
const EXPECTED = new Set([
  "PoolsmithVault_RebalanceNotAllowed",
  "PoolsmithVault_PriceOutsideBand",
  "PoolsmithVault_StaleOracle",
]);

const chains: Record<number, Chain> = { [anvil.id]: anvil, [unichainSepolia.id]: unichainSepolia };
const chainId = await createPublicClient({ transport: http(rpc) }).getChainId();
const chain = chains[chainId];
if (!chain) throw new Error(`unsupported chain ${chainId}; expected anvil (31337) or Unichain Sepolia (1301)`);

const publicClient = createPublicClient({ chain, transport: http(rpc) });
const walletClient = createWalletClient({ chain, transport: http(rpc), account });

let busy = false;

async function tick(block: bigint) {
  if (busy) return;
  busy = true;
  try {
    const count = await publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "strategyCount" });
    for (let id = 1n; id <= count; id++) {
      try {
        const { request } = await publicClient.simulateContract({
          address: vault,
          abi: vaultAbi,
          functionName: "poke",
          args: [id],
          account,
        });
        const hash = await walletClient.writeContract(request);
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        log(`block ${block}: poked strategy ${id} in ${hash} (${receipt.status})`);
      } catch (error) {
        const reason = revertName(error);
        if (reason && EXPECTED.has(reason)) continue; // not allowed now; try again next block
        log(`block ${block}: poke(${id}) failed: ${reason ?? (error as Error).message}`);
      }
    }
  } finally {
    busy = false;
  }
}

function revertName(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
  return revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

function log(message: string) {
  console.log(`${new Date().toISOString()} ${message}`);
}

log(`keeper ${account.address} watching vault ${vault} on ${chain.name}`);
publicClient.watchBlockNumber({ onBlockNumber: tick, emitOnBegin: true });
