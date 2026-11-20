/**
 * Badges: each comes from one real on-chain fact and nothing else, with the rule stated here. Strategy badges describe a
 * strategy; a smith's badges are the ones their strategies earned plus two of their own.
 */
import { MIN_RECORD_WEEKS, type StrategyView } from "./stats.ts";

export type BadgeId = "original" | "first-strike" | "beat-holding" | "royalty" | "three-weeks";

export type BadgeInfo = { id: BadgeId; name: string; /** The rule, in plain words. */ rule: string };

export const BADGES: BadgeInfo[] = [
  { id: "original", name: "Original", rule: "First to register its exact rules, not a copy." },
  { id: "first-strike", name: "First strike", rule: "Forged a first strategy." },
  { id: "beat-holding", name: "Beat holding", rule: "Depositors ahead of holding a full week after the first deposit by someone other than the creator." },
  { id: "royalty", name: "Royalty earned", rule: "Paid a creator's cut by someone else, so depositors came out ahead." },
  { id: "three-weeks", name: `${MIN_RECORD_WEEKS} weeks`, rule: `Reached ${MIN_RECORD_WEEKS} weeks of record and is ranked.` },
];

export const badgeInfo = (id: BadgeId): BadgeInfo => BADGES.find((b) => b.id === id)!;

/** Badges one strategy has earned. Original comes from the vault's own copy flag, never from a name. */
export function strategyBadges(v: Pick<StrategyView, "strategy" | "weeks" | "resultPct" | "outsideWeeks">): BadgeId[] {
  const out: BadgeId[] = [];
  if (!v.strategy.isCopy) out.push("original");
  // The week counts from the first deposit by someone other than the creator, so a creator's own seed alone never starts it.
  if (v.outsideWeeks >= 1 && v.resultPct !== null && v.resultPct > 0) out.push("beat-holding");
  if (v.weeks >= MIN_RECORD_WEEKS && v.resultPct !== null) out.push("three-weeks");
  return out;
}

/**
 * Badges a smith has earned: First strike for having forged a strategy, Royalty earned once any depositor has paid a
 * cut, and any strategy badge one of their strategies has.
 */
export function smithBadges(strategies: Pick<StrategyView, "strategy" | "weeks" | "resultPct" | "outsideWeeks" | "royaltiesFromOthers">[]): BadgeId[] {
  const have = new Set<BadgeId>();
  if (strategies.length > 0) have.add("first-strike");
  if (strategies.some((s) => s.royaltiesFromOthers > 0)) have.add("royalty");
  for (const s of strategies) for (const b of strategyBadges(s)) have.add(b);
  return BADGES.map((b) => b.id).filter((id) => have.has(id));
}

/** Which of a smith's strategies earned each badge, so the page can point at them. First strike points at the first forged. */
export function badgeSources<T extends Pick<StrategyView, "id" | "strategy" | "weeks" | "resultPct" | "outsideWeeks" | "royaltiesFromOthers">>(strategies: T[]): Map<BadgeId, T[]> {
  const out = new Map<BadgeId, T[]>();
  const add = (id: BadgeId, s: T) => out.set(id, [...(out.get(id) ?? []), s]);
  const sorted = [...strategies].sort((a, b) => a.id - b.id);
  if (sorted[0]) add("first-strike", sorted[0]);
  for (const s of sorted) {
    if (s.royaltiesFromOthers > 0) add("royalty", s);
    for (const b of strategyBadges(s)) add(b, s);
  }
  return out;
}
