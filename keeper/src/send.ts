// Sending a swap through the deployed PoolAligner, shared by the aligner and the trader: the call itself, its gas
// cost with the L1 data fee, the simulation that settles its gas limit, the USDC approval, and reading the swap back
// out of the receipt.
import {
  BaseError,
  ResourceNotFoundRpcError,
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { unichainSepolia } from "viem/chains";
import { estimateL1Fee } from "viem/op-stack";
import type { PoolKey } from "./pool.ts";

export const alignerAbi = parseAbi([
  "function align((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint256 maxIn, uint160 sqrtPriceLimitX96) payable returns (uint256 amountIn, uint256 amountOut)",
  "function alignAndRebalance((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint256 maxIn, uint160 sqrtPriceLimitX96, uint256[] strategyIds) payable returns (uint256 amountIn, uint256 amountOut)",
]);
const managerEventsAbi = parseAbi([
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
]);

/**
 * Added to an approve's gas estimate. A load-balanced RPC can estimate on a node a block behind, against a different
 * allowance. Two writes of one allowance slot differ by less than a cold zero-to-nonzero SSTORE (EIP-2929: 22,100).
 */
const APPROVE_STALE_HEADROOM = 22_100n;

/**
 * Gas for an ETH-selling trade is taken out of the amount offered. The estimate is doubled because the gas price can
 * rise between estimating and sending; the unspent ETH is refunded by the aligner anyway.
 */
export const GAS_RESERVE_FACTOR = 2n;

export type AlignArgs = { key: PoolKey; zeroForOne: boolean; amount: bigint; limit: bigint; due: bigint[] };

/**
 * The alignAndRebalance call. Selling ETH sends the amount as value; the aligner refunds what the swap does not use.
 * An empty `due` is a plain swap: the aligner then passes no hookData and the hook skips the autopilot. `gas` is the
 * autopilot's own limit when strategies are offered, else undefined for the node's estimate.
 */
export function alignRequest(aligner: Address, account: Account, a: AlignArgs, gas: bigint | undefined) {
  return {
    address: aligner,
    abi: alignerAbi,
    functionName: "alignAndRebalance" as const,
    args: [a.key, a.zeroForOne, a.amount, a.limit, a.due] as const,
    value: a.zeroForOne ? a.amount : 0n,
    gas,
    account,
  };
}

/** The plain `align` call, for a pool with no strategies to offer: no ids and no autopilot gas, the node estimates. */
export function plainAlignRequest(aligner: Address, account: Account, a: Omit<AlignArgs, "due">) {
  return {
    address: aligner,
    abi: alignerAbi,
    functionName: "align" as const,
    args: [a.key, a.zeroForOne, a.amount, a.limit] as const,
    value: a.zeroForOne ? a.amount : 0n,
    gas: undefined,
    account,
  };
}

export type AlignRequest = ReturnType<typeof alignRequest> | ReturnType<typeof plainAlignRequest>;

export function encodeAlign(request: AlignRequest): Hex {
  return request.functionName === "align"
    ? encodeFunctionData({ abi: alignerAbi, functionName: "align", args: request.args })
    : encodeFunctionData({ abi: alignerAbi, functionName: "alignAndRebalance", args: request.args });
}

// The two calls differ in their arguments, so each call to viem narrows on the function name.
function simulateOne(client: PublicClient, request: AlignRequest, blockNumber: bigint | undefined) {
  return request.functionName === "align"
    ? client.simulateContract({ ...request, blockNumber })
    : client.simulateContract({ ...request, blockNumber });
}

/** The node's gas estimate for the call, at `blockNumber` or the latest block. */
export function estimateAlignGas(client: PublicClient, request: AlignRequest, blockNumber?: bigint): Promise<bigint> {
  return request.functionName === "align"
    ? client.estimateContractGas({ ...request, blockNumber })
    : client.estimateContractGas({ ...request, blockNumber });
}

/** The L2 gas and L1 data fee of a call, in wei, at the current gas price. */
export async function gasCost(
  client: PublicClient,
  chain: Chain,
  account: Account,
  to: Address,
  gas: bigint,
  data: Hex,
  value: bigint,
): Promise<bigint> {
  const [gasPrice, l1Fee] = await Promise.all([
    client.getGasPrice(),
    chain.id === unichainSepolia.id ? estimateL1Fee(client, { account, to, data, value, chain }) : Promise.resolve(0n),
  ]);
  return gas * gasPrice + l1Fee;
}

/**
 * Simulates the swap and settles its gas limit, both at `blockNumber` (an approval's block) when there is one. A
 * node behind that block answers "resource not found" (-32001 on this RPC). Retrying once a block, for at most
 * `giveUpMs`, is cheaper than failing: each new attempt pays for an approval, and pins to a newer block that the next
 * node may lack as well. The gas is estimated here too because an estimate at latest on a lagging node would revert
 * for want of the allowance. A dry run sends nothing, so it settles no gas limit.
 */
export async function simulateAlign(
  client: PublicClient,
  chain: Chain,
  request: AlignRequest,
  blockNumber: bigint | undefined,
  dryRun: boolean,
  giveUpMs: number,
): Promise<{ result: readonly [bigint, bigint]; gas: bigint | undefined }> {
  const giveUpAt = Date.now() + giveUpMs;
  for (;;) {
    try {
      const { result } = await simulateOne(client, request, blockNumber);
      const gas = dryRun ? undefined : (request.gas ?? (await estimateAlignGas(client, request, blockNumber)));
      return { result, gas };
    } catch (e) {
      const behind = e instanceof BaseError && e.walk((x) => x instanceof ResourceNotFoundRpcError) !== null;
      if (blockNumber === undefined || !behind || Date.now() >= giveUpAt) throw e;
      await new Promise((r) => setTimeout(r, chain.blockTime ?? 1_000));
    }
  }
}

/** Sends the simulated swap with the gas limit settled there, so the send does no estimate on a lagging node. */
export async function sendAlign(
  client: PublicClient,
  walletClient: WalletClient,
  chain: Chain,
  request: AlignRequest,
  gas: bigint | undefined,
): Promise<TransactionReceipt> {
  const hash =
    request.functionName === "align"
      ? await walletClient.writeContract({ ...request, gas, chain })
      : await walletClient.writeContract({ ...request, gas, chain });
  return client.waitForTransactionReceipt({ hash });
}

/** Sets the USDC allowance to the aligner and waits for it; throws when the approval reverts. */
export async function approveAligner(
  client: PublicClient,
  walletClient: WalletClient,
  chain: Chain,
  account: Account,
  usdc: Address,
  aligner: Address,
  amount: bigint,
): Promise<TransactionReceipt> {
  const args = [aligner, amount] as const;
  const gas = await client.estimateContractGas({ address: usdc, abi: erc20Abi, functionName: "approve", args, account });
  const hash = await walletClient.writeContract({ address: usdc, abi: erc20Abi, functionName: "approve", args, gas: gas + APPROVE_STALE_HEADROOM, chain, account });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`approve of ${Number(amount) / 1e6} USDC to the aligner reverted in ${hash}`);
  return receipt;
}

/**
 * The pool's Swap event in a receipt (the last one, if several), or undefined. With the autopilot the sender's output
 * includes a reward, which this event does not show.
 */
export function poolSwap(
  receipt: TransactionReceipt,
  manager: Address,
  poolId: Hex,
): { amount0: bigint; amount1: bigint; sqrtPriceX96: bigint } | undefined {
  let found: { amount0: bigint; amount1: bigint; sqrtPriceX96: bigint } | undefined;
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== manager.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: managerEventsAbi, data: l.data, topics: l.topics });
      if (ev.eventName !== "Swap" || ev.args.id !== poolId) continue;
      found = { amount0: ev.args.amount0, amount1: ev.args.amount1, sqrtPriceX96: ev.args.sqrtPriceX96 };
    } catch {
      // not an event of this ABI
    }
  }
  return found;
}

/** What a receipt cost in wei: L2 gas at the price paid, plus the L1 data fee an OP-stack receipt carries. */
export function paidFor(receipt: TransactionReceipt): bigint {
  const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? 0n;
  return receipt.gasUsed * receipt.effectiveGasPrice + l1Fee;
}
