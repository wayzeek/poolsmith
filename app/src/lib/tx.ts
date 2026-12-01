import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Abi, type Address } from "viem";

const REVERTS: Record<string, string> = {
  PoolsmithVault_InvalidConfig: "The vault rejected one of the rules. Check the range, trigger and shares, then try again.",
  PoolsmithVault_UnknownStrategy: "That strategy does not exist.",
  PoolsmithVault_NotSmith: "Only the creator of this strategy can do that.",
  PoolsmithVault_Retired: "The creator stopped new deposits to this strategy. Withdrawals are still open.",
  PoolsmithVault_InsufficientAmount: "The amount is too small to place. Add more ETH and USDC.",
  PoolsmithVault_TooFewShares:
    "The deposit would mint fewer shares than your minimum. Raise the slippage tolerance or deposit a little more.",
  PoolsmithVault_Slippage: "The payout fell below your minimum because the pool moved. Raise the slippage tolerance and try again.",
  PoolsmithVault_InsufficientShares: "You hold fewer shares than that. Lower the amount.",
  PoolsmithVault_SameBlock: "You deposited in this block. Wait for the next block, then withdraw.",
  PoolsmithVault_StaleOracle: "The price feed is out of date, so this cannot run right now. Try again later.",
  PoolsmithVault_RebalanceNotAllowed: "The strategy's rules do not allow a rebalance now.",
  PoolsmithVault_PriceOutsideBand: "The pool price is too far from the oracle price. Try again once arbitrage closes the gap.",
  PoolsmithVault_InvalidAuthorization: "Your signature was not accepted. It may have expired or been used already. Try again.",
  PoolsmithZapper_LimitOutsideBand: "The price feed has no fresh reading, so the swap cannot be placed right now. Try again later.",
  PoolsmithZapper_InvalidInput: "The amounts do not add up. Refresh the page and try again.",
  PoolsmithVault_EthTransferFailed: "Sending ETH failed. Check the recipient can receive ETH.",
};

export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "You rejected the request in your wallet. Nothing was sent and nothing was spent.";
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && REVERTS[name]) return REVERTS[name];
    if (name) return `The contract refused the transaction (${name}). Check your amounts and try again.`;
    if (/insufficient funds/i.test(e.message)) return "Your wallet does not hold enough ETH for the amount plus gas. Lower the amount or add ETH.";
    return e.shortMessage || "The transaction failed. Check your wallet and try again.";
  }
  return e instanceof Error ? e.message : "Something went wrong. Try again.";
}

export type Call = {
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  /** Said in the toast while the wallet is asked to confirm this call, when calls are sent one after another. */
  step?: string;
};

/** True when the error is the person closing or declining the wallet's request. */
export function isRejection(e: unknown): boolean {
  if (e instanceof BaseError && e.walk((x) => x instanceof UserRejectedRequestError)) return true;
  const code = (e as { code?: number } | null)?.code;
  if (code === 4001) return true;
  return e instanceof Error && /user (rejected|denied)|rejected the request/i.test(e.message);
}

/** True when waiting for a receipt or a call bundle ran out of patience. The transaction itself may still land. */
export function isTimeout(e: unknown): boolean {
  if (e instanceof BaseError && e.walk((x) => /Timeout/i.test((x as Error).name))) return true;
  return e instanceof Error && /Timeout|timed out/i.test(`${e.name} ${e.message}`);
}
