import { ticksToPct } from "./rules.ts";
import { sidePct } from "./range.ts";
import { fmtPct } from "./format.ts";
import { PRESETS } from "./rules-form.ts";
import type { ConfigData } from "./types.ts";

export const bandPct = (c: ConfigData) => ticksToPct(c.halfWidth);
export const triggerPct = (c: ConfigData) => ticksToPct(c.trigger);

/**
 * The preset a strategy's band is closest to, in the same words as the starting points on Forge: Active, Balanced or
 * Steady. Closest by width on a log scale, so the split points are the geometric means of the neighbouring presets.
 */
export function kindOf(c: ConfigData): "Active" | "Balanced" | "Steady" {
  const h = c.halfWidth;
  if (h <= Math.sqrt(PRESETS.active.config.halfWidth * PRESETS.balanced.config.halfWidth)) return "Active";
  if (h <= Math.sqrt(PRESETS.balanced.config.halfWidth * PRESETS.calm.config.halfWidth)) return "Balanced";
  return "Steady";
}

/**
 * One plain sentence on how a strategy behaves, for a depositor who will never read its rules. It says only what its rules
 * set (the band's width and when it moves back) and the trade-off any band of that width has, never a result: narrow
 * bands earn more while ETH stays inside them and fall behind faster when it moves a lot, wide bands the reverse.
 */
export function styleLine(c: ConfigData): string {
  const { down, up } = sidePct(c.halfWidth);
  const kind = kindOf(c);
  const width = kind === "Active" ? "narrow" : kind === "Steady" ? "wide" : "medium";
  const rules = `Keeps your money in a ${width} price band, about ${fmtPct((down + up) / 2)}% either side of ETH's price, and moves it back when ETH is ${fmtPct(triggerPct(c))}% from the middle.`;
  const tradeOff =
    kind === "Active"
      ? "Earns more while ETH stays inside, and falls behind faster when ETH moves a lot."
      : kind === "Steady"
        ? "Earns less, and copes better when ETH moves a lot."
        : "In between on fees and on risk.";
  return `${rules} ${tradeOff}`;
}

/** Where the band's width came from, known only for the two demo strategies; otherwise it is the creator's choice. */
export function whyBand(replayName: string | undefined): string {
  if (replayName === "Active ETH") return "one day of typical ETH movement, measured over the 30 days before the backtest";
  if (replayName === "Steady ETH") return "one week of typical ETH movement, measured over the 30 days before the backtest";
  return "set by its creator";
}

/** Seconds as minutes for the "apart or more" sentence: 2550 s is 42.5 minutes. */

/** Whole weeks of record to a label: "1 week", "2 weeks". */
export const weeksText = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;

/** "12 minutes", "26 hours": how long ago, from seconds. */
export function agoText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return "under a minute";
  if (s < 3600) return `${Math.round(s / 60)} minutes`;
  if (s < 172800) return Math.round(s / 3600) === 1 ? "1 hour" : `${Math.round(s / 3600)} hours`;
  return `${Math.round(s / 86400)} days`;
}
