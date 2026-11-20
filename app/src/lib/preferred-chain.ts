import { useSyncExternalStore } from "react";

/**
 * The network a visitor picked while no wallet was connected. With a wallet, the wallet's own network decides; without
 * one, this does. It lives in memory only, so a reload goes back to the default.
 */
let preferred: number | undefined;
const subscribers = new Set<() => void>();

export function setPreferredChain(id: number) {
  preferred = id;
  subscribers.forEach((f) => f());
}

export function usePreferredChain(): number | undefined {
  return useSyncExternalStore(
    (f) => {
      subscribers.add(f);
      return () => subscribers.delete(f);
    },
    () => preferred,
    () => undefined,
  );
}
