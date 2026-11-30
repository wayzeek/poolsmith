"use client";

import { useSyncExternalStore } from "react";
import { MAX_SLIPPAGE_BPS, MIN_SLIPPAGE_BPS, slippageBps } from "./slippage.ts";

/** Auto's value: the app's long-standing default, small because one band move or a few swaps shift the mix by about that. */
export const AUTO_SLIPPAGE = "0.5";
/** Above this, a trade is worth sandwiching: the warning Uniswap shows at the same level. */
export const HIGH_SLIPPAGE_BPS = 500;

type Stored = { auto: boolean; custom: string };
const KEY = "poolsmith.slippage";
const DEFAULT: Stored = { auto: true, custom: "" };
const listeners = new Set<() => void>();

function read(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const v = JSON.parse(raw) as Partial<Stored>;
    return { auto: v.auto !== false, custom: typeof v.custom === "string" ? v.custom : "" };
  } catch {
    return DEFAULT;
  }
}

let cache: Stored | null = null;
let cacheRaw: string | null = null;
function snapshot(): Stored {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (cache && raw === cacheRaw) return cache;
  cacheRaw = raw;
  cache = read();
  return cache;
}

function write(v: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // A private window can refuse storage: the setting then lasts for this page only.
    cache = v;
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export type SlippageWarning = "low" | "high" | "invalid" | null;

/**
 * The maximum slippage, shared by deposit, withdraw and forge and kept per browser: Auto, or a percentage typed freely.
 * `bps` is what transactions use: below 0.1% the floor is used, and above 50% the value is refused and Auto's applies until it is fixed.
 */
export function useSlippage() {
  const s = useSyncExternalStore(subscribe, snapshot, () => DEFAULT);
  const customBps = slippageBps(s.custom);
  const n = Number(s.custom);
  const warning: SlippageWarning = s.auto || s.custom.trim() === ""
    ? null
    : !Number.isFinite(n) || n * 100 > MAX_SLIPPAGE_BPS || n <= 0
      ? "invalid"
      : n * 100 < MIN_SLIPPAGE_BPS
        ? "low"
        : customBps !== null && customBps > HIGH_SLIPPAGE_BPS
          ? "high"
          : null;
  // Below the floor, the floor is used: a tighter limit would only make the transaction fail.
  const low = warning === "low";
  const usable = !s.auto && (customBps !== null || low);
  const bps = !usable ? slippageBps(AUTO_SLIPPAGE)! : low ? MIN_SLIPPAGE_BPS : customBps!;
  const text = !usable ? AUTO_SLIPPAGE : low ? String(MIN_SLIPPAGE_BPS / 100) : s.custom.trim();
  return {
    auto: !usable,
    text,
    bps,
    custom: s.custom,
    warning,
    setAuto: () => write({ auto: true, custom: s.custom }),
    setCustom: (custom: string) => write({ auto: custom.trim() === "", custom }),
  };
}
