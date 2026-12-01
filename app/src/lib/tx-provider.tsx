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
   * reported like any refused transaction, and "Try again" asks for a fresh one. It gets `say`, which replaces the
   * toast's text, so each signature can name the step the person is on.
   */
  calls: Call[] | ((say: (text: string) => void) => Promise<Call[]>);
  /** Said while the one batched confirmation is open. Calls sent one after another say their own `step`. */
  batchStep?: string;
  /**
   * Runs after the calls are confirmed. It may return a plan to continue with in the same click, such as a forge after
   * its swap: the toast stays pending and shows that plan, so "Try again" after a failure resumes there, not at the
   * start. Returning nothing ends the run.
   */
  next?: (result: TxResult) => Plan | void | Promise<Plan | void>;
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
      if (!isConnected) {
        busy.current = false;
        setToast({ id, status: "fail", message: "Connect a wallet first.", chainId: plan.chainId, hidden: false, plan });
        return null;
      }
      setToast({ id, status: "pending", message: `${plan.pending} Waiting for confirmation.`, chainId: plan.chainId, hidden: false, plan });
      /** Waits until `f` settles, however long that takes: a slow chain is not a failed transaction. */
      const patiently = async <T,>(f: () => Promise<T>, current: Plan): Promise<T> => {
        for (;;) {
          try {
            return await f();
          } catch (e) {
            if (!isTimeout(e)) throw e;
            patch(id, { message: `${current.pending} Still confirming. This can take a while.` });
          }
        }
      };
      const sequential = async (current: Plan, calls: Call[]): Promise<TxResult> => {
        let hash: Hex = "0x";
        const logs: Log[] = [];
        for (const c of calls) {
          if (c.step) patch(id, { message: c.step });
          hash = await writeContract(config, { address: c.address, abi: c.abi as Abi, functionName: c.functionName, args: c.args as readonly unknown[], value: c.value, chainId: current.chainId as never } as never);
          patch(id, { hash, message: `${current.pending} Waiting for confirmation.` });
          const receipt = await patiently(() => waitForTransactionReceipt(config, { hash, chainId: current.chainId as never }), current);
          if (receipt.status !== "success") throw new Error("The transaction was mined but reverted, so nothing changed.");
          logs.push(...(receipt.logs as Log[]));
        }
        return { hash: hash === "0x" ? undefined : hash, logs };
      };
      /** Sends one plan's calls and waits for them. */
      const execute = async (current: Plan): Promise<TxResult> => {
        if (getAccount(config).chainId !== current.chainId) await switchChain(config, { chainId: current.chainId as never });
        const say = (text: string) => patch(id, { message: text });
        const calls = typeof current.calls === "function" ? await current.calls(say) : current.calls;
        let result: TxResult | null = null;
        if (calls.length > 1 && (await canBatch(current.chainId))) {
          let sent: { id: string } | null = null;
          try {
            if (current.batchStep) say(current.batchStep);
            sent = (await sendCalls(config, {
              chainId: current.chainId as never,
              forceAtomic: true,
              calls: calls.map((c) => ({ to: c.address, abi: c.abi as Abi, functionName: c.functionName, args: c.args, value: c.value })),
            } as never)) as { id: string };
          } catch (e) {
            // A declined request stays declined. Anything else means this wallet cannot batch here after all, so
            // remember that (a page then signs a permit instead of batching) and do the calls one after another.
            if (isRejection(e)) throw e;
            queryClient.setQueryData(["batch", current.chainId, getAccount(config).address], false);
          }
          if (sent) {
            say(`${current.pending} Waiting for confirmation.`);
            const res = await patiently(() => waitForCallsStatus(config, { id: sent!.id }), current);
            if (res.status !== "success") throw new Error("The batch was mined but reverted, so nothing changed.");
            const receipts = res.receipts ?? [];
            result = { hash: receipts[receipts.length - 1]?.transactionHash as Hex | undefined, logs: receipts.flatMap((r) => (r.logs ?? []) as unknown as Log[]) };
          }
        }
        if (!result) result = await sequential(current, calls);
        await queryClient.invalidateQueries();
        return result;
      };
      let current = plan;
      try {
        let result = await execute(current);
        for (;;) {
          // The step just confirmed, so a failure to prepare the following one must not read as this step failing,
          // and "Try again" must not repeat it: the page's own button picks up where this left off.
          let next: Plan | void;
          try {
            next = await current.next?.(result);
          } catch (e) {
            patch(id, { status: "fail", plan: undefined, message: `${current.ok} The next step could not start: ${explain(e)} Click the button again to continue.`, hash: result.hash, hidden: false });
            return result;
          }
          if (!next) break;
          current = next;
          patch(id, { plan: current, message: `${current.pending} Waiting for confirmation.` });
          result = await execute(current);
        }
        patch(id, { status: "ok", message: current.ok, hash: result.hash, hidden: false });
        hideTimer.current = setTimeout(() => patch(id, { hidden: true }), TOAST_HIDE_MS);
        return result;
      } catch (e) {
        if (isRejection(e)) patch(id, { status: "rejected", message: "You rejected the request. Nothing was sent.", hidden: false });
        else patch(id, { status: "fail", message: `${current.fail} ${explain(e)}`, hidden: false });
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
