import type { Rules } from "./rules.ts";

export type ReplayStrategy = {
  value: number[];
  hold: number[];
  rebalances: number;
  exitGross: number;
  exitHold: number;
  royalty: number;
  /** Fees the strategy earned over the week, USDC raw units. */
  strategyFees?: number;
};

/** One week's figures for a strategy in a replay run, or its total, in dollars and percentages (see out-sim's `summary`). */
export type WeekFigures = {
  fees: number;
  rebalances: number;
  moneyStart: number;
  moneyEnd: number;
  moneyChangePct: number;
  holdChangePct: number;
  vsHoldingPct: number;
  vsHoldingUsd: number;
};

/** The `summary` key of a multi-week run: per-week and total figures for each strategy, and ETH's price at each week's start. */
export type RunSummary = {
  weekStarts: number[];
  ethPrice: number[];
  ethMovePct: number[];
  strategies: Record<string, { weeks: WeekFigures[]; total: WeekFigures; royalty: number }>;
};

export type ReplayData = {
  summary?: RunSummary;
  times: number[];
  oracle: number[];
  swapsReplayed: number;
  swapsFailed: number;
  swapsRoutedAway: number;
  swapsSkipped: number;
  valueNote: string;
  strategies: { name: string; result: ReplayStrategy }[];
};

export type ReplaySettings = {
  week: string;
  startPrice: number;
  dailyVolatility: number;
  meanChainlinkUpdateSeconds: number;
  strategies: (Rules & { name: string; why?: string })[];
};

export async function loadReplay(week: string): Promise<{ data: ReplayData; settings: ReplaySettings | null }> {
  const res = await fetch(`/replay/replay-${week}.json`);
  if (!res.ok) throw new Error(`The backtest for the week of ${week} is not available yet.`);
  const raw = (await res.json()) as Record<string, unknown>;
  const known = new Set(["summary", "weekStarts", "times", "oracle", "swapsReplayed", "swapsFailed", "swapsRoutedAway", "swapsSkipped", "valueNote", "arbsFailed", "baseFee"]);
  const strategies = Object.entries(raw)
    .filter(([k, v]) => !known.has(k) && typeof v === "object" && v !== null && !Array.isArray(v))
    .map(([name, v]) => ({ name, result: v as ReplayStrategy }));
  const sres = await fetch(`/replay/replay-${week}-settings.json`);
  const settings = sres.ok ? ((await sres.json()) as ReplaySettings) : null;
  return {
    data: {
      times: raw.times as number[],
      oracle: raw.oracle as number[],
      swapsReplayed: raw.swapsReplayed as number,
      swapsFailed: raw.swapsFailed as number,
      swapsRoutedAway: (raw.swapsRoutedAway as number | undefined) ?? 0,
      swapsSkipped: (raw.swapsSkipped as number | undefined) ?? 0,
      valueNote: (raw.valueNote as string | undefined) ?? "",
      summary: raw.summary as RunSummary | undefined,
      strategies,
    },
    settings,
  };
}

/** The replay to show: the latest multi-week run when there is one, otherwise the latest single week. */
export async function loadLatest(): Promise<string | null> {
  const res = await fetch("/replay/index.json");
  if (!res.ok) return null;
  const idx = (await res.json()) as { weeks: string[]; latest?: string };
  return idx.latest ?? idx.weeks[idx.weeks.length - 1] ?? null;
}
