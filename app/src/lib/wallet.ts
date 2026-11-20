"use client";
import { useSyncExternalStore } from "react";
import { useAccount } from "wagmi";

const none = () => () => {};

/** False during server render and the first client render, true afterwards. */
export function useHydrated(): boolean {
  return useSyncExternalStore(none, () => true, () => false);
}

/**
 * The wallet account, safe to branch on in render.
 *
 * Rule: anything that depends on the wallet or the clock renders its server-safe state (disconnected) until the page
 * has hydrated, then switches. wagmi reconnects from storage on the client only, so reading `useAccount` directly makes
 * the first client render differ from the server HTML and React reports a hydration mismatch. Import this instead of
 * `useAccount` from wagmi in components.
 */
export function useWallet() {
  const account = useAccount();
  const hydrated = useHydrated();
  if (hydrated) return account;
  return { ...account, address: undefined, isConnected: false, isConnecting: false, isReconnecting: false, status: "disconnected" as const, chainId: undefined, connector: undefined };
}
