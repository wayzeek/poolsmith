"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useConfig } from "wagmi";
import { getAccount, getCapabilities, sendCalls, switchChain, waitForCallsStatus, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import type { Abi, Hex, Log } from "viem";
import { capabilitiesFor, supportsAtomic } from "./batch.ts";
import { explain, isRejection, isTimeout, type Call } from "./tx.ts";

export type Plan = {
  /** What kind of action this is, so a page can tell its own transaction is under way. */
  kind: string;
  chainId: number;
  /**
   * One call sends as a normal transaction; several are sent as one atomic batch when the wallet supports it. A function
   * builds the calls once the run starts, for a call that needs something signed first: a refused signature is then
   * reported like any refused transaction, and "Try again" asks for a fresh one.
   */
  calls: Call[] | (() => Promise<Call[]>);
  /** Said while the transaction is pending, e.g. "Depositing." */
  pending: string;
  ok: string;
  fail: string;
};

/** What a confirmed run leaves behind: the last transaction hash and every log its receipts hold. */
export type TxResult = { hash?: Hex; logs: Log[] };

export type ToastState = {
  id: number;
  status: "pending" | "ok" | "fail" | "rejected";
  message: string;
  hash?: Hex;
  chainId: number;
  hidden: boolean;
  plan?: Plan;
};

type Ctx = {
  toast: ToastState | null;
  /** Kind of the transaction currently pending, or null. One transaction runs at a time. */
  pendingKind: string | null;
  /** Resolves with the result once confirmed, or null when it failed, was rejected or another one is pending. */
  run: (plan: Plan) => Promise<TxResult | null>;
  dismiss: () => void;
  /** Whether the connected wallet can batch calls atomically on this chain (EIP-5792). False on any error. */
  canBatch: (chainId: number) => Promise<boolean>;
};

const TxContext = createContext<Ctx | null>(null);

export function useTx(): Ctx {
  const c = useContext(TxContext);
  if (!c) throw new Error("useTx needs the TxProvider");
  return c;
}

/** How long a finished toast stays before it hides itself. A courtesy, long enough to read a sentence and a link. */
const TOAST_HIDE_MS = 9000;

export function TxProvider({ children }: { children: ReactNode }) {
  const config = useConfig();
  const { isConnected } = useAccount();
  const queryClient = useQueryClient();
  const [toast, setToast] = useState<ToastState | null>(null);
  const seq = useRef(0);
  const busy = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const patch = useCallback((id: number, next: Partial<ToastState>) => setToast((t) => (t && t.id === id ? { ...t, ...next } : t)), []);

  const canBatch = useCallback(
    async (chainId: number) => {
      try {
        const account = getAccount(config).address;
        if (!account) return false;
        const res = await getCapabilities(config, { account, chainId } as never);
        return supportsAtomic(capabilitiesFor(res, chainId) ?? res);
      } catch {
        return false;
      }
    },
    [config],
  );

  const run = useCallback(
    async (plan: Plan): Promise<TxResult | null> => {
      if (busy.current) return null;
      busy.current = true;
      const id = ++seq.current;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      const pendingText = `${plan.pending} Waiting for confirmation.`;
      if (!isConnected) {
        busy.current = false;
        setToast({ id, status: "fail", message: "Connect a wallet first.", chainId: plan.chainId, hidden: false, plan });
        return null;
      }
      setToast({ id, status: "pending", message: pendingText, chainId: plan.chainId, hidden: false, plan });
      const stillConfirming = () => patch(id, { message: `${plan.pending} Still confirming. This can take a while.` });
      /** Waits until `f` settles, however long that takes: a slow chain is not a failed transaction. */
      const patiently = async <T,>(f: () => Promise<T>): Promise<T> => {
        for (;;) {
          try {
            return await f();
          } catch (e) {
            if (!isTimeout(e)) throw e;
            stillConfirming();
          }
        }
      };
      const sequential = async (calls: Call[]): Promise<TxResult> => {
        let hash: Hex = "0x";
        const logs: Log[] = [];
        for (const c of calls) {
          hash = await writeContract(config, { address: c.address, abi: c.abi as Abi, functionName: c.functionName, args: c.args as readonly unknown[], value: c.value, chainId: plan.chainId as never } as never);
          patch(id, { hash });
          const receipt = await patiently(() => waitForTransactionReceipt(config, { hash, chainId: plan.chainId as never }));
          if (receipt.status !== "success") throw new Error("The transaction was mined but reverted, so nothing changed.");
          logs.push(...(receipt.logs as Log[]));
        }
        return { hash: hash === "0x" ? undefined : hash, logs };
      };
      try {
        if (getAccount(config).chainId !== plan.chainId) await switchChain(config, { chainId: plan.chainId as never });
        const calls = typeof plan.calls === "function" ? await plan.calls() : plan.calls;
        let result: TxResult | null = null;
        if (calls.length > 1 && (await canBatch(plan.chainId))) {
          let sent: { id: string } | null = null;
          try {
            sent = (await sendCalls(config, {
              chainId: plan.chainId as never,
              forceAtomic: true,
              calls: calls.map((c) => ({ to: c.address, abi: c.abi as Abi, functionName: c.functionName, args: c.args, value: c.value })),
            } as never)) as { id: string };
          } catch (e) {
            // A declined request stays declined. Anything else means this wallet cannot batch here after all, so
            // remember that (the page then shows the two-step form) and do the calls one after another.
            if (isRejection(e)) throw e;
            queryClient.setQueryData(["batch", plan.chainId, getAccount(config).address], false);
          }
          if (sent) {
            const res = await patiently(() => waitForCallsStatus(config, { id: sent!.id }));
            if (res.status !== "success") throw new Error("The batch was mined but reverted, so nothing changed.");
            const receipts = res.receipts ?? [];
            result = { hash: receipts[receipts.length - 1]?.transactionHash as Hex | undefined, logs: receipts.flatMap((r) => (r.logs ?? []) as unknown as Log[]) };
          }
        }
        if (!result) result = await sequential(calls);
        await queryClient.invalidateQueries();
        patch(id, { status: "ok", message: plan.ok, hash: result.hash, hidden: false });
        hideTimer.current = setTimeout(() => patch(id, { hidden: true }), TOAST_HIDE_MS);
        return result;
      } catch (e) {
        if (isRejection(e)) patch(id, { status: "rejected", message: "You rejected the request. Nothing was sent.", hidden: false });
        else patch(id, { status: "fail", message: `${plan.fail} ${explain(e)}`, hidden: false });
        return null;
      } finally {
        busy.current = false;
      }
    },
    [config, isConnected, canBatch, patch, queryClient],
  );

  const dismiss = useCallback(() => setToast((t) => (t ? { ...t, hidden: true } : t)), []);

  const value = useMemo<Ctx>(
    () => ({ toast, pendingKind: toast?.status === "pending" ? (toast.plan?.kind ?? null) : null, run, dismiss, canBatch }),
    [toast, run, dismiss, canBatch],
  );
  return <TxContext.Provider value={value}>{children}</TxContext.Provider>;
}
