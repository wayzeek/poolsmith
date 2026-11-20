import { ticksToPct } from "./rules.ts";
import type { ConfigData } from "./types.ts";

/** Bands narrower than this are called Narrow, the rest Wide: The split between the two demo strategies (±2.7% and ±7.1%). A label for lists, not a rule of the vault. */
export const NARROW_BELOW_PCT = 5;

export const bandPct = (c: ConfigData) => ticksToPct(c.halfWidth);
export const triggerPct = (c: ConfigData) => ticksToPct(c.trigger);

export function kindOf(c: ConfigData): "Narrow" | "Wide" {
  return bandPct(c) < NARROW_BELOW_PCT ? "Narrow" : "Wide";
}

/** One line on what the strategy trades off, from its band alone. */
export function shortOf(c: ConfigData): string {
  return kindOf(c) === "Narrow"
    ? "earns more fees, but gives back more when ETH moves a lot"
    : "earns fewer fees, but copes better when ETH moves a lot";
}

/** Where the band's width came from, known only for the two demo strategies; otherwise it is the creator's choice. */
export function whyBand(replayName: string | undefined): string {
  if (replayName === "Active ETH") return "one day of typical ETH movement, measured over the 30 days before the replayed week";
  if (replayName === "Steady ETH") return "one week of typical ETH movement, measured over the 30 days before the replayed week";
  return "set by its creator";
}

/** Seconds as minutes for the "apart or more" sentence: 2550 s is 42.5 minutes. */
export const cooldownMinutes = (seconds: number) => String(parseFloat((seconds / 60).toFixed(2)));

/** Whole weeks of record to a label: "1 week", "2 weeks". */
export const weeksText = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;

/** "12 minutes", "26 hours": how long ago, from seconds. */
export function agoText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return "under a minute";
  if (s < 3600) return `${Math.round(s / 60)} minutes`;
  if (s < 172800) return `${Math.round(s / 3600)} hours`;
  return `${Math.round(s / 86400)} days`;
}
