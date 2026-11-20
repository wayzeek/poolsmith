import type { Address } from "viem";
import { estimateExit } from "./exit.ts";
import { strategyAssets, valueOf, type Assets } from "./liquidity.ts";
import { ROYALTY_GRACE_AGE } from "./oracle.ts";
import { usdOf } from "./position.ts";
import type { AccountData, StrategyData } from "./types.ts";

export const WEEK = 7 * 24 * 3600;
/**
 * A strategy needs this many weeks of on-chain record before it is ranked. The rule: one week can be luck, such as a
 * good run in the price, and three is the minimum for a record to say something about the rules.
 */
export const MIN_RECORD_WEEKS = 3;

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

export type Holder = { account: Address; data: AccountData };

export type StrategyInputs = {
  strategy: StrategyData;
  name: string;
  holders: Holder[];
  withdrawals: WithdrawalLog[];
  fees: FeeLog[];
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
  /** Creator's cut already paid out of withdrawals, in dollars. */
  royaltiesPaid: number;
  weeks: number;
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
  for (const w of withdrawals) {
    const p = w.priceX96 > 0n ? p96(w.priceX96) : m.price;
    const royalty = Number(w.royalty0) * p + Number(w.royalty1);
    const gross = Number(w.payout0) * p + Number(w.payout1) + royalty;
    result += Number(w.resultVsHold) - royalty;
    held += gross - Number(w.resultVsHold);
    royalties += royalty;
  }
  let depositors = 0;
  for (const h of holders) {
    if (h.data.shares === 0n) continue;
    depositors++;
    const holdNow = Number(h.data.basis0) * m.price + Number(h.data.basis1);
    const exit = estimateExit(s, h.data, assets, m.price, h.data.shares, unpriced);
    const worth = s.totalShares > 0n ? (Number(h.data.shares) / Number(s.totalShares)) * valueOf(assets, m.price) : 0;
    held += holdNow;
    result += worth - holdNow - (exit?.royalty ?? 0);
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
    royaltiesPaid: usdOf(royalties),
    weeks: Math.max(0, Math.floor((now - Number(s.forgedAt)) / WEEK)),
    held: usdOf(held),
  };
}

export type RankRow = { view: StrategyView; rank: number | null; weeksToGo: number };

/**
 * Ranks strategies by result vs holding once they have MIN_RECORD_WEEKS of record. Unranked ones follow in id order
 * with the weeks they still need.
 */
export function rankStrategies(views: StrategyView[]): RankRow[] {
  const ranked = views
    .filter((v) => v.weeks >= MIN_RECORD_WEEKS && v.resultPct !== null)
    .sort((a, b) => (b.resultPct as number) - (a.resultPct as number) || a.id - b.id)
    .map((view, i): RankRow => ({ view, rank: i + 1, weeksToGo: 0 }));
  const rest = views
    .filter((v) => !(v.weeks >= MIN_RECORD_WEEKS && v.resultPct !== null))
    .sort((a, b) => a.id - b.id)
    .map((view): RankRow => ({ view, rank: null, weeksToGo: Math.max(0, MIN_RECORD_WEEKS - view.weeks) }));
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
 * A creator's rank comes only from their strategies' records: Apprentice for having made one, Journeyman for a
 * strategy with MIN_RECORD_WEEKS of record, Master for such a strategy that is ahead of holding after the cut.
 */
export function rankOf(views: StrategyView[]): CreatorRank {
  const seasoned = views.filter((v) => v.weeks >= MIN_RECORD_WEEKS);
  if (seasoned.some((v) => (v.resultPct ?? -1) > 0)) return "Master";
  if (seasoned.length > 0) return "Journeyman";
  return "Apprentice";
}

const ORDER: CreatorRank[] = ["Master", "Journeyman", "Apprentice"];

export function creatorRows(views: StrategyView[]): CreatorRow[] {
  const by = new Map<string, StrategyView[]>();
  for (const v of views) {
    const k = v.smith.toLowerCase();
    by.set(k, [...(by.get(k) ?? []), v]);
  }
  return [...by.entries()]
    .map(([k, vs]): CreatorRow => ({
      address: vs[0].smith,
      rank: rankOf(vs),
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
 * can imitate another. A name that appears more than once always carries the strategy's id.
 */
export function nameLabels(views: StrategyView[]): Map<number, string> {
  const count = new Map<string, number>();
  for (const v of views) count.set(nameKey(v.name), (count.get(nameKey(v.name)) ?? 0) + 1);
  return new Map(
    views.map((v) => {
      const shown = displayName(v.name);
      // A name that already contains something like "#3" could pass itself off as another strategy's id marker, so it
      // always gets its real id appended too.
      const needsId = (count.get(nameKey(v.name)) ?? 0) > 1 || /#\s*\p{Nd}/u.test(shown);
      return [v.id, needsId ? `${shown} · #${v.id}` : shown];
    }),
  );
}

/**
 * A name as it is shown: the same clean-up as `nameKey` without the case folding, so formatting and direction
 * characters can't reorder or hide part of it on screen.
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

/**
 * What a name looks like to a reader: compatibility-normalised (so full-width and ligature forms match plain ones),
 * with zero-width, formatting and control characters removed, runs of white space collapsed and case folded. Two names
 * with the same key look the same on screen. Lookalike letters from other alphabets are not folded; those are caught
 * by the copy line, which comes from the vault's own `isCopy`, never from a name.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Cc}]/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}
