"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

/** One row of the pool's activity, as the indexer's /activity serves it (keeper/src/activity.ts). */
export type ActivityRow = {
  kind: "buy" | "sell" | "deposit" | "withdraw" | "forge" | "move";
  time: number;
  blockNumber: number;
  logIndex: number;
  tx: string;
  /** The account behind it; for a swap, the transaction's sender. */
  who: string;
  /** For a swap, the contract it went through. */
  via?: string;
  eth: number;
  usdc: number;
  price: number | null;
  strategyId: number | null;
  /** For a swap, the fee it paid to the pool's liquidity, in dollars; absent from an older indexer. */
  feeUsd?: number;
  low?: number;
  high?: number;
};

export type ActivityFilter = "all" | "swaps" | "liquidity" | "strategy";
export type PoolStats = { asOf: number; volume24h: number; fees24h: number; swaps24h: number };

/** Live refresh: about as often as Unichain's blocks are worth a look for a person watching. */
const POLL_MS = 10_000;
const PAGE = 25;

const indexer = () => process.env.NEXT_PUBLIC_INDEXER_URL?.replace(/\/$/, "") ?? null;

/**
 * Null when the indexer has no activity to give (none configured, an older indexer's 404, or a 503 while it is still
 * indexing). A failed request throws instead, so a refresh that times out keeps the rows already shown.
 */
async function get<T>(path: string): Promise<T | null> {
  const base = indexer();
  if (!base) return null;
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(5_000) });
  if (res.status === 404 || res.status === 503) return null;
  if (!res.ok) throw new Error(`indexer answered ${res.status}`);
  return (await res.json()) as T;
}

const key = (r: ActivityRow) => `${r.blockNumber}:${r.logIndex}`;
const newer = (a: ActivityRow, b: ActivityRow) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex;

/**
 * The pool's activity, newest first. Only the newest page is polled (every ten seconds); older pages are read once,
 * when "Load more" asks, and never refetched, so new rows arriving at the top never push loaded rows out. The two are
 * merged without duplicates. `unavailable` is true when the indexer has no activity to give.
 */
export function usePoolActivity(filter: ActivityFilter, strategyId: number) {
  const params = (before: string | null) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (filter === "strategy") q.set("strategy", String(strategyId));
    else q.set("type", filter);
    if (before) q.set("before", before);
    return `/activity?${q}`;
  };
  const head = useQuery({
    queryKey: ["pool-activity-head", filter, strategyId],
    queryFn: () => get<{ rows: ActivityRow[]; next: string | null }>(params(null)),
    refetchInterval: POLL_MS,
  });
  const older = useInfiniteQuery({
    queryKey: ["pool-activity-older", filter, strategyId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => get<{ rows: ActivityRow[]; next: string | null }>(params(pageParam)),
    getNextPageParam: (last) => last?.next ?? null,
    staleTime: Infinity,
  });
  const seen = new Set<string>();
  const rows: ActivityRow[] = [];
  for (const r of [...(head.data?.rows ?? []), ...(older.data?.pages.flatMap((p) => p?.rows ?? []) ?? [])]) {
    if (seen.has(key(r))) continue;
    seen.add(key(r));
    rows.push(r);
  }
  rows.sort(newer);
  const first = older.data?.pages[0];
  return {
    rows,
    // Unavailable only when nothing was ever read: a later 404, 503 or timeout keeps the rows already shown.
    unavailable: rows.length === 0 && older.isFetched && (first === null || older.isError),
    loading: !older.isFetched && !older.isError,
    hasMore: older.hasNextPage,
    loadingMore: older.isFetchingNextPage,
    loadMore: () => void older.fetchNextPage(),
  };
}

export function usePoolStats() {
  return useQuery({ queryKey: ["pool-stats"], queryFn: () => get<PoolStats>("/pool-stats"), refetchInterval: POLL_MS });
}
