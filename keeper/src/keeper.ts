// Poolsmith keeper: on every new block, simulates poke(id) for each strategy and sends the ones that would succeed.
// A poke only succeeds when the strategy's own rules, the oracle and the price band allow it, so simulating it is
// the whole check; the vault pays the caller from the strategy's keeper budget.
//
// Anyone can forge a strategy, so a keeper that pokes everything could be made to spend gas on strategies whose
// keeper budget cannot pay it back. This one only sends a poke when the strategy's budget, valued at the oracle
// price, covers the estimated gas cost, unless the strategy is listed in ALWAYS_POKE.
//
// Env: ALWAYS_POKE (optional, comma-separated strategy ids to poke even when their budget is short).
import {
  BaseError,
  ContractFunctionRevertedError,
  HttpRequestError,
  LimitExceededRpcError,
  RpcRequestError,
  createWalletClient,
  encodeFunctionData,
  http,
  type Account,
  type PublicClient,
} from "viem";
import { unichainSepolia } from "viem/chains";
import { estimateL1Fee } from "viem/op-stack";
import { vaultAbi } from "@poolsmith/abi";
import { log, type Config } from "./config.ts";

const Q96 = 2n ** 96n;

// Reverts that mean "not allowed right now"; anything else is logged.
const EXPECTED = new Set([
  "PoolsmithVault_RebalanceNotAllowed",
  "PoolsmithVault_PriceOutsideBand",
  "PoolsmithVault_StaleOracle",
]);

/** `dryRun` simulates and reports but never sends a transaction. */
export function startKeeper(config: Config, publicClient: PublicClient, account: Account, dryRun: boolean) {
  const { chain, vault } = config;
  const walletClient = createWalletClient({ chain, transport: http(config.rpc), account });
  const alwaysPoke = new Set(
    (process.env.ALWAYS_POKE ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => BigInt(s)),
  );
  // Strategies already reported as skipped, so the log says it once rather than every block.
  const reportedShort = new Set<bigint>();

  let busy = false;
  let lastCheckAt = 0;

  // Called every block (1s on Unichain), but checks at most once per poll interval, as the aligner and indexer do:
  // one pass costs a call or more per strategy, and a public RPC rate-limits the whole process.
  async function tick(block: bigint) {
    const now = Date.now();
    if (busy || now - lastCheckAt < config.pollMs) return;
    busy = true;
    lastCheckAt = now;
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
          if (dryRun) {
            log(`block ${block}: dry run, would poke strategy ${id}`);
            continue;
          }
          const hash = await walletClient.writeContract(request);
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          log(`block ${block}: poked strategy ${id} in ${hash} (${receipt.status})`);
        } catch (error) {
          const reason = revertName(error);
          if (reason && EXPECTED.has(reason)) continue; // not allowed now; try again next pass
          // shortMessage, not message: viem's full message includes the request URL, which can carry an API key.
          if (isTransportFailure(error)) {
            // The RPC itself failed (a rate limit, say): the other strategies would hit it too, so end the pass.
            log(`block ${block}: poke(${id}) could not reach the RPC: ${shortMessage(error)}; ending this pass`);
            break;
          }
          log(`block ${block}: poke(${id}) failed: ${reason ?? shortMessage(error)}`);
        }
      }
    } catch (error) {
      // A failed read (a rate limit, a node blip) must not end the process: the next pass tries again.
      log(`block ${block}: keeper pass failed: ${shortMessage(error)}; trying again next pass`);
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


  log(`keeper ${account.address} watching vault ${vault} on ${chain.name}${dryRun ? " (dry run, sends nothing)" : ""}`);
  publicClient.watchBlockNumber({ onBlockNumber: tick, emitOnBegin: true });
}

function shortMessage(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.name : "unknown error";
}

/**
 * Whether the RPC failed rather than the contract: no HTTP answer at all, a non-2xx HTTP answer (the public Unichain
 * RPC's rate limit is a 429 carrying JSON-RPC code -32016), or a node's own rate-limit error.
 */
function isTransportFailure(error: unknown): boolean {
  return (
    error instanceof BaseError &&
    error.walk(
      (e) =>
        e instanceof HttpRequestError ||
        e instanceof LimitExceededRpcError ||
        (e instanceof RpcRequestError && e.status !== undefined),
    ) !== null
  );
}

function revertName(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
  return revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
}
