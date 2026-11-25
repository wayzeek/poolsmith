import type { Address, Hex } from "viem";
import type { RebalanceLog } from "./chain-data.ts";
import { estimateExit } from "./exit.ts";
import { strategyAssets, valueOf, type Assets } from "./liquidity.ts";
import { ROYALTY_GRACE_AGE } from "./oracle.ts";
import type { RankedFrom } from "./live-words.ts";
import { usdOf } from "./position.ts";
import type { AccountData, StrategyData } from "./types.ts";

export const WEEK = 7 * 24 * 3600;

export type WithdrawalLog = {
  strategyId: number;
  account: Address;
  payout0: bigint;
  payout1: bigint;
  royalty0: bigint;
  royalty1: bigint;
  resultVsHold: bigint;
  priceX96: bigint;
};

export type FeeLog = { strategyId: number; fee0: bigint; fee1: bigint; time: number };

/** `putIn` is what the holder put in at the prices of their deposits, in USDC raw units, when it could be read. */
export type Holder = { account: Address; data: AccountData; putIn?: number };

export type StrategyInputs = {
  strategy: StrategyData;
  name: string;
  holders: Holder[];
  withdrawals: WithdrawalLog[];
  fees: FeeLog[];
  /** Unix time of the first deposit by anyone other than the creator, or null if there has been none. */
  firstOutsideDeposit?: number | null;
  /** Unix time of the strategy's first deposit, or its forge time if there has been none. */
  launchedAt: number;
  /** Band moves since forging; see countBandMoves. */
  bandMoves: number;
  /** The live record's gap to holding for $1,000 put in at launch, in percent; null without one (see liveRecord). */
  recordPct?: number | null;
};

/** The price inputs a strategy's figures are valued at. */
export type PriceInputs = { price: number; sqrtPool: number; staleness: number };

export type StrategyView = {
  id: number;
  name: string;
  strategy: StrategyData;
  smith: Address;
  hallmark: `0x${string}`;
  status: "open" | "retired";
  /** Everything the strategy holds, in dollars at the oracle price. */
  tvl: number;
  /** Fees collected in the last 7 days, in dollars. */
  fees7d: number;
  /** Unique accounts holding shares now. */
  depositors: number;
  /** Everyone's result against holding, after the creator's cut, as a percentage; null with nothing measured. */
  resultPct: number | null;
  /** The live record: $1,000 put in at launch against holding the same tokens, after the cut, in percent; null without one. Ranking reads this. */
  recordPct: number | null;
  /** Creator's cut already paid out of withdrawals, in dollars. */
  royaltiesPaid: number;
  /** The part of it paid by withdrawals other than the creator's own, so paying yourself earns nothing. */
  royaltiesFromOthers: number;
  /** What open positions are worth against what they put in (at the prices of their deposits), in percent; null if unknown. */
  changePct: number | null;
  /** Whole weeks since the first deposit by someone other than the creator; 0 if there has been none. */
  outsideWeeks: number;
  weeks: number;
  /** Unix time of the strategy's first deposit, or its forge time if there has been none. */
  launchedAt: number;
  /** Times its band has moved since forging, by a keeper or by the autopilot inside a swap. */
  bandMoves: number;
  /** The depositors' money at the oracle price, used to size the record. */
  held: number;
};

const p96 = (x: bigint) => Number(x) / 2 ** 96;

/**
 * One strategy's headline numbers from its on-chain state and events.
 *
 * Result vs holding adds what every depositor has realised on withdrawals to what current holders are ahead or behind
 * now, minus the creator's cut either way, and divides by the value of holding what all of them put in. The held value
 * of a withdrawal is its payout plus royalty minus its recorded result, at the price that withdrawal used.
 */
export function strategyView(inp: StrategyInputs, m: PriceInputs, now: number): StrategyView {
  const { strategy: s, holders, withdrawals, fees } = inp;
  const assets = strategyAssets(s, m.sqrtPool);
  const unpriced = m.staleness > ROYALTY_GRACE_AGE;

  let result = 0;
  let held = 0;
  let royalties = 0;
  let royaltiesOthers = 0;
  for (const w of withdrawals) {
    const p = w.priceX96 > 0n ? p96(w.priceX96) : m.price;
    const royalty = Number(w.royalty0) * p + Number(w.royalty1);
    const gross = Number(w.payout0) * p + Number(w.payout1) + royalty;
    result += Number(w.resultVsHold) - royalty;
    held += gross - Number(w.resultVsHold);
    royalties += royalty;
    if (w.account.toLowerCase() !== s.smith.toLowerCase()) royaltiesOthers += royalty;
  }
  let depositors = 0;
  let openWorth = 0;
  let openPut = 0;
  for (const h of holders) {
    if (h.data.shares === 0n) continue;
    depositors++;
    const holdNow = Number(h.data.basis0) * m.price + Number(h.data.basis1);
    const exit = estimateExit(s, h.data, assets, m.price, h.data.shares, unpriced);
    const worth = s.totalShares > 0n ? (Number(h.data.shares) / Number(s.totalShares)) * valueOf(assets, m.price) : 0;
    held += holdNow;
    result += worth - holdNow - (exit?.royalty ?? 0);
    if (h.putIn !== undefined && h.putIn > 0) {
      openWorth += worth - (exit?.royalty ?? 0);
      openPut += h.putIn;
    }
  }

  const cutoff = now - WEEK;
  const fees7d = fees.filter((f) => f.time >= cutoff).reduce((n, f) => n + Number(f.fee0) * m.price + Number(f.fee1), 0);

  return {
    id: s.id,
    name: inp.name,
    strategy: s,
    smith: s.smith,
    hallmark: s.hallmark,
    status: s.retired ? "retired" : "open",
    tvl: usdOf(valueOf(assets, m.price)),
    fees7d: usdOf(fees7d),
    depositors,
    resultPct: held > 0 ? (result / held) * 100 : null,
    recordPct: inp.recordPct ?? null,
    royaltiesPaid: usdOf(royalties),
    royaltiesFromOthers: usdOf(royaltiesOthers),
    changePct: openPut > 0 ? (openWorth / openPut - 1) * 100 : null,
    outsideWeeks: inp.firstOutsideDeposit ? Math.max(0, Math.floor((now - inp.firstOutsideDeposit) / WEEK)) : 0,
    weeks: Math.max(0, Math.floor((now - Number(s.forgedAt)) / WEEK)),
    launchedAt: inp.launchedAt,
    bandMoves: inp.bandMoves,
    held: usdOf(held),
  };
}

/**
 * How many times a strategy's band has moved: its rebalances, leaving out the one logged in its forge transaction,
 * which places the first band rather than moving it. Keeper pokes and in-swap autopilot moves both count.
 */
export function countBandMoves(rebalances: Pick<RebalanceLog, "strategyId" | "tx">[], id: number, forgeTx: Hex | undefined): number {
  const forge = forgeTx?.toLowerCase();
  return rebalances.filter((r) => r.strategyId === id && r.tx.toLowerCase() !== forge).length;
}

type RankFacts = Pick<StrategyView, "launchedAt" | "bandMoves" | "recordPct">;

/**
 * A strategy is ranked once it has been live a week and its band has moved, with a result to rank by. A week spans one
 * full weekday and weekend cycle; the band move guards against luck, since a week when ETH barely moves never tests the
 * band.
 */
export function isRanked(v: RankFacts, now: number): boolean {
  return now - v.launchedAt >= WEEK && v.bandMoves >= 1 && v.recordPct !== null;
}

/** When an unranked strategy will be ranked: on a date while under a week live, or after its first band move. */
export function rankedFrom(v: RankFacts, now: number): RankedFrom {
  if (isRanked(v, now)) return null;
  if (now - v.launchedAt < WEEK) return { date: v.launchedAt + WEEK };
  if (v.bandMoves < 1) return { afterMove: true };
  return null;
}

export type RankRow = { view: StrategyView; rank: number | null };

/** Ranks the ranked strategies (see isRanked) by their live record against holding. Unranked ones follow in id order. */
export function rankStrategies(views: StrategyView[], now: number): RankRow[] {
  const ranked = views
    .filter((v) => isRanked(v, now))
    .sort((a, b) => (b.recordPct as number) - (a.recordPct as number) || a.id - b.id)
    .map((view, i): RankRow => ({ view, rank: i + 1 }));
  const rest = views
    .filter((v) => !isRanked(v, now))
    .sort((a, b) => a.id - b.id)
    .map((view): RankRow => ({ view, rank: null }));
  return [...ranked, ...rest];
}

export type CreatorRank = "Apprentice" | "Journeyman" | "Master";

export type CreatorRow = {
  address: Address;
  rank: CreatorRank;
  strategies: StrategyView[];
  /** Creator's cut already paid in withdrawals, in dollars. */
  earned: number;
  bestWeeks: number;
};

/**
 * A creator's rank comes only from their strategies' records: Apprentice for having made one, Journeyman for a ranked
 * strategy, Master for a ranked strategy that is ahead of holding after the cut.
 */
export function rankOf(views: StrategyView[], now: number): CreatorRank {
  const ranked = views.filter((v) => isRanked(v, now));
  if (ranked.some((v) => (v.recordPct as number) > 0)) return "Master";
  if (ranked.length > 0) return "Journeyman";
  return "Apprentice";
}

const ORDER: CreatorRank[] = ["Master", "Journeyman", "Apprentice"];

/** The ranks from first to highest, how each is reached (the same rules as rankOf), and the gear its smiths wear. */
export const RANKS: { name: CreatorRank; rule: string; gear: string }[] = [
  { name: "Apprentice", rule: "Forge a strategy.", gear: "a blue bandana" },
  { name: "Journeyman", rule: "Have a ranked strategy: live a week, and its band has moved.", gear: "blue forge goggles" },
  { name: "Master", rule: "Have a ranked strategy that is ahead of holding after the cut.", gear: "a horned smith's helmet" },
];

export function creatorRows(views: StrategyView[], now: number): CreatorRow[] {
  const by = new Map<string, StrategyView[]>();
  for (const v of views) {
    const k = v.smith.toLowerCase();
    by.set(k, [...(by.get(k) ?? []), v]);
  }
  return [...by.entries()]
    .map(([k, vs]): CreatorRow => ({
      address: vs[0].smith,
      rank: rankOf(vs, now),
      strategies: vs.sort((a, b) => a.id - b.id),
      earned: vs.reduce((n, v) => n + v.royaltiesPaid, 0),
      bestWeeks: Math.max(...vs.map((v) => v.weeks)),
      // k kept for stable ordering below
    }))
    .sort((a, b) => ORDER.indexOf(a.rank) - ORDER.indexOf(b.rank) || b.earned - a.earned || a.address.localeCompare(b.address));
}

export type { Assets };

const sameHash = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The first strategy registered with a hallmark: the lowest id among those that share it. The vault records the same
 * thing in `firstWithHallmark`; this finds it from the strategies already loaded.
 */
export function firstRegistration(views: StrategyView[], hallmark: string): StrategyView | undefined {
  return views.filter((v) => sameHash(v.hallmark, hallmark)).sort((a, b) => a.id - b.id)[0];
}

/** The strategy this one copies: the first registration of its rules, when this is not it and the vault marks it a copy. */
export function originalOf(views: StrategyView[], v: StrategyView): StrategyView | undefined {
  if (!v.strategy.isCopy) return undefined;
  const first = firstRegistration(views, v.hallmark);
  return first && first.id !== v.id ? first : undefined;
}

/**
 * How to show a strategy's name. Names are free text that anyone can choose, so two strategies can share one, and one
 * can imitate another, including by writing something that looks like an id. Every label therefore carries the
 * strategy's real id, which only the vault assigns, so a name can never pass itself off as another strategy.
 */
export function nameLabels(views: StrategyView[]): Map<number, string> {
  return new Map(views.map((v) => [v.id, `${displayName(v.name)} #${v.id}`]));
}

/**
 * A name as it is shown: compatibility-normalised, with formatting, direction, control and blank-looking characters
 * removed and white space collapsed, so no character can reorder or hide part of it on screen.
 */
export function displayName(name: string): string {
  const shown = name
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Cc}\p{Co}\p{Cn}\u115F\u1160\u3164\uFFA0\u2800]/gu, "")
    .replace(/\p{M}{3,}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return shown || "Unnamed strategy";
}

