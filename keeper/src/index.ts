// Poolsmith keeper: on every new block, simulates poke(id) for each strategy and sends the ones that would succeed.
// A poke only succeeds when the strategy's own rules, the oracle and the price band allow it, so simulating it is
// the whole check; the vault pays the caller from the strategy's keeper budget.
//
// Anyone can forge a strategy, so a keeper that pokes everything could be made to spend gas on strategies whose
// keeper budget cannot pay it back. This one only sends a poke when the strategy's budget, valued at the oracle
// price, covers the estimated gas cost, unless the strategy is listed in ALWAYS_POKE.
//
// Env: RPC_URL, PRIVATE_KEY (the keeper's account), VAULT (vault address),
//      ALWAYS_POKE (optional, comma-separated strategy ids to poke even when their budget is short).
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { anvil, unichainSepolia } from "viem/chains";
import { estimateL1Fee } from "viem/op-stack";
import { vaultAbi } from "@poolsmith/abi";

const rpc = required("RPC_URL");
const vault = required("VAULT") as Address;
const account = privateKeyToAccount(required("PRIVATE_KEY") as Hex);
const alwaysPoke = new Set(
  (process.env.ALWAYS_POKE ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => BigInt(s)),
);
const Q96 = 2n ** 96n;
// Strategies already reported as skipped, so the log says it once rather than every block.
const reportedShort = new Set<bigint>();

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
        if (!alwaysPoke.has(id) && !(await budgetCovers(id))) {
          if (!reportedShort.has(id)) {
            log(`block ${block}: strategy ${id} may rebalance but its keeper budget does not cover the gas; skipping`);
            reportedShort.add(id);
          }
          continue;
        }
        reportedShort.delete(id);
        const hash = await walletClient.writeContract(request);
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        log(`block ${block}: poked strategy ${id} in ${hash} (${receipt.status})`);
      } catch (error) {
        const reason = revertName(error);
        if (reason && EXPECTED.has(reason)) continue; // not allowed now; try again next block
        // shortMessage, not message: viem's full message includes the request URL, which can carry an API key.
        log(`block ${block}: poke(${id}) failed: ${reason ?? shortMessage(error)}`);
      }
    }
  } finally {
    busy = false;
  }
}

// Whether the strategy's keeper budget, valued at the oracle price, covers this poke's estimated cost: L2 gas at the
// suggested gas price plus, on Unichain, the L1 data fee. A poke the rules allow always moves the base range (the
// vault requires the trigger to be at least one tick spacing), so it is always rewarded, up to the budget; the one
// exception is a range already pinned at the extreme usable ticks.
async function budgetCovers(id: bigint): Promise<boolean> {
  const data = encodeFunctionData({ abi: vaultAbi, functionName: "poke", args: [id] });
  const [strategy, [priceX96], gas, gasPrice, l1Fee] = await Promise.all([
    publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "getStrategy", args: [id] }),
    publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "oraclePrice" }),
    publicClient.estimateContractGas({ address: vault, abi: vaultAbi, functionName: "poke", args: [id], account }),
    publicClient.getGasPrice(),
    chain.id === unichainSepolia.id
      ? estimateL1Fee(publicClient, { account, to: vault, data, chain })
      : Promise.resolve(0n),
  ]);
  const cost = gas * gasPrice + l1Fee;
  const budgetInWei = priceX96 === 0n ? strategy.budget0 : strategy.budget0 + (strategy.budget1 * Q96) / priceX96;
  return budgetInWei >= cost;
}

function shortMessage(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.name : "unknown error";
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
