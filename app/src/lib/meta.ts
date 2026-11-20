import { ticksToPct } from "./rules.ts";
import { PRESETS } from "./rules-form.ts";
import type { ConfigData } from "./types.ts";

export const bandPct = (c: ConfigData) => ticksToPct(c.halfWidth);
export const triggerPct = (c: ConfigData) => ticksToPct(c.trigger);

/**
 * The preset a strategy's band is closest to, in the same words as the starting points on Forge: Active, Balanced or
 * Calm. Closest by width on a log scale, so the split points are the geometric means of the neighbouring presets.
 */
export function kindOf(c: ConfigData): "Active" | "Balanced" | "Calm" {
  const h = c.halfWidth;
  if (h <= Math.sqrt(PRESETS.active.config.halfWidth * PRESETS.balanced.config.halfWidth)) return "Active";
  if (h <= Math.sqrt(PRESETS.balanced.config.halfWidth * PRESETS.calm.config.halfWidth)) return "Balanced";
  return "Calm";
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
