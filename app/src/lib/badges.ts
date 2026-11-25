/**
 * Badges: each comes from one real on-chain fact and nothing else, with the rule stated here. Strategy badges describe a
 * strategy; a smith's badges are the ones their strategies earned plus two of their own.
 */
import { isRanked, type StrategyView } from "./stats.ts";

export type BadgeId = "original" | "first-strike" | "beat-holding" | "royalty" | "ranked";

export type BadgeInfo = { id: BadgeId; name: string; /** The rule, in plain words. */ rule: string };

export const BADGES: BadgeInfo[] = [
  { id: "original", name: "Original", rule: "First to register its exact rules, not a copy." },
  { id: "first-strike", name: "First strike", rule: "Forged a first strategy." },
  { id: "beat-holding", name: "Beat holding", rule: "$1,000 put in at launch is ahead of holding after the cut, a full week after the first deposit by someone other than the creator." },
  { id: "royalty", name: "Royalty earned", rule: "Paid a creator's cut by someone else, so depositors came out ahead." },
  { id: "ranked", name: "Ranked", rule: "Live a week, and its band has moved at least once." },
];

export const badgeInfo = (id: BadgeId): BadgeInfo => BADGES.find((b) => b.id === id)!;

/** Badges one strategy has earned. Original comes from the vault's own copy flag, never from a name. */
type BadgeFacts = Pick<StrategyView, "strategy" | "launchedAt" | "bandMoves" | "recordPct" | "outsideWeeks">;

export function strategyBadges(v: BadgeFacts, now: number): BadgeId[] {
  const out: BadgeId[] = [];
  if (!v.strategy.isCopy) out.push("original");
  // The week counts from the first deposit by someone other than the creator, so a creator's own seed alone never starts it.
  // It reads the live record, the figure every table shows, so the badge never contradicts the row it sits in.
  if (v.outsideWeeks >= 1 && v.recordPct !== null && v.recordPct > 0) out.push("beat-holding");
  if (isRanked(v, now)) out.push("ranked");
  return out;
}

/**
 * Badges a smith has earned: First strike for having forged a strategy, Royalty earned once any depositor has paid a
 * cut, and any strategy badge one of their strategies has.
 */
export function smithBadges(strategies: (BadgeFacts & Pick<StrategyView, "royaltiesFromOthers">)[], now: number): BadgeId[] {
  const have = new Set<BadgeId>();
  if (strategies.length > 0) have.add("first-strike");
  if (strategies.some((s) => s.royaltiesFromOthers > 0)) have.add("royalty");
  for (const s of strategies) for (const b of strategyBadges(s, now)) have.add(b);
  return BADGES.map((b) => b.id).filter((id) => have.has(id));
}

/** Which of a smith's strategies earned each badge, so the page can point at them. First strike points at the first forged. */
export function badgeSources<T extends BadgeFacts & Pick<StrategyView, "id" | "royaltiesFromOthers">>(strategies: T[], now: number): Map<BadgeId, T[]> {
  const out = new Map<BadgeId, T[]>();
  const add = (id: BadgeId, s: T) => out.set(id, [...(out.get(id) ?? []), s]);
  const sorted = [...strategies].sort((a, b) => a.id - b.id);
  if (sorted[0]) add("first-strike", sorted[0]);
  for (const s of sorted) {
    if (s.royaltiesFromOthers > 0) add("royalty", s);
    for (const b of strategyBadges(s, now)) add(b, s);
  }
  return out;
}
