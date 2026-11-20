"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useSwitchChain, useWriteContract } from "wagmi";
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Abi, type Address } from "viem";
import { useDeployment } from "./hooks.ts";

const REVERTS: Record<string, string> = {
  PoolsmithVault_InvalidConfig: "The vault rejected one of the rules. Check the range, trigger and shares, then try again.",
  PoolsmithVault_UnknownStrategy: "That strategy does not exist.",
  PoolsmithVault_NotSmith: "Only the smith who forged this strategy can do that.",
  PoolsmithVault_Retired: "This strategy is retired and takes no new deposits. Withdrawals are still open.",
  PoolsmithVault_InsufficientAmount: "The amount is too small to place. Add more ETH and USDC.",
  PoolsmithVault_TooFewShares:
    "The deposit would mint fewer shares than your minimum. Raise the slippage tolerance or deposit a little more.",
  PoolsmithVault_Slippage: "The payout fell below your minimum because the pool moved. Raise the slippage tolerance and try again.",
  PoolsmithVault_InsufficientShares: "You hold fewer shares than that. Lower the amount.",
  PoolsmithVault_SameBlock: "You deposited in this block. Wait for the next block, then withdraw.",
  PoolsmithVault_StaleOracle: "The price feed is out of date, so this cannot run right now. Try again later.",
  PoolsmithVault_RebalanceNotAllowed: "The strategy's rules do not allow a rebalance now.",
  PoolsmithVault_PriceOutsideBand: "The pool price is too far from the oracle price. Try again once arbitrage closes the gap.",
  PoolsmithVault_EthTransferFailed: "Sending ETH failed. Check the recipient can receive ETH.",
};

export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "You rejected the request in your wallet. Try again when you are ready.";
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && REVERTS[name]) return REVERTS[name];
    if (name) return `The contract refused the transaction (${name}). Check your amounts and try again.`;
    if (/insufficient funds/i.test(e.message)) return "Your wallet does not hold enough ETH for the amount plus gas. Lower the amount or add ETH.";
    return e.shortMessage || "The transaction failed. Check your wallet and try again.";
  }
  return e instanceof Error ? e.message : "Something went wrong. Try again.";
}

export type TxState =
  | { status: "idle" }
  | { status: "working"; step: string }
  | { status: "done"; message: string }
  | { status: "error"; message: string };

export type Call = {
  step: string;
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
};

/** Runs calls one after another, waiting for each receipt, then refreshes every query. */
export function useSend() {
  const { writeContractAsync } = useWriteContract();
  const { isConnected, chainId: walletChain } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { client, chainId } = useDeployment();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: "idle" });

  const run = useCallback(
    async (calls: Call[], doneMessage: string): Promise<boolean> => {
      if (!isConnected) {
        setState({ status: "error", message: "Connect a wallet first." });
        return false;
      }
      try {
        if (walletChain !== chainId) await switchChainAsync({ chainId });
        for (const c of calls) {
          setState({ status: "working", step: c.step });
          const hash = await writeContractAsync({
            address: c.address,
            abi: c.abi as Abi,
            functionName: c.functionName,
            args: c.args as readonly unknown[],
            value: c.value,
            chainId,
          });
          const receipt = await client!.waitForTransactionReceipt({ hash });
          if (receipt.status !== "success")
            throw new Error(`${c.step} The transaction was mined but reverted, so nothing changed. Check the amounts and try again.`);
        }
        await queryClient.invalidateQueries();
        setState({ status: "done", message: doneMessage });
        return true;
      } catch (e) {
        setState({ status: "error", message: explain(e) });
        return false;
      }
    },
    [isConnected, walletChain, chainId, switchChainAsync, writeContractAsync, client, queryClient],
  );

  return { state, run, reset: () => setState({ status: "idle" }) };
}
