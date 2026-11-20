/**
 * The plain-language sliders on Create: each runs between two plain words and maps to one or two of the seven rules.
 * Every end of every scale is derived from the demo strategies or the vault, so none is an invented number.
 */
import { PRESETS, type RuleForm, editForm } from "./rules-form.ts";
import { ticksToPct } from "./rules.ts";

/** Slider steps. A slider is an integer from 0 to this. */
export const STEPS = 100;

/**
 * ETH's typical daily movement over the 30 days before the replayed week (data/replay-2026-11-09-settings.json,
 * dailyVolatility). A band of N days of movement is this times the square root of N, which is how the demo bands were
 * set: Active is one day, Calm is one week.
 */
export const DAILY_VOLATILITY = 0.026718645732168665;
const bandForDays = (days: number) => (Math.exp(DAILY_VOLATILITY * Math.sqrt(days)) - 1) * 100;

/**
 * The band slider's ends: a quarter of a day of movement (about ±1.3%, tighter than Active, which is where a band stops
 * being worth moving), and thirty days (about ±15.8%), the window the demo's volatility is measured over, beyond which
 * the band says nothing the measurement does. Log scale, since a band's width is a ratio.
 */
export const BAND_MIN_PCT = bandForDays(0.25);
export const BAND_MAX_PCT = bandForDays(30);

/** Slider position 0 (wide and calm) to STEPS (narrow and busy) for a band of ±pct. */
export function bandToStep(pct: number): number {
  if (!(pct > 0)) return 0;
  const pos = Math.log(BAND_MAX_PCT / pct) / Math.log(BAND_MAX_PCT / BAND_MIN_PCT);
  return Math.round(Math.min(1, Math.max(0, pos)) * STEPS);
}
export function stepToBand(step: number): number {
  const pos = step / STEPS;
  return BAND_MAX_PCT * Math.pow(BAND_MIN_PCT / BAND_MAX_PCT, pos);
}

/** The mean time between Chainlink ETH/USD updates in the 30 days before the replayed week, the demo's cooldown. */
export const MEAN_UPDATE_SECONDS = PRESETS.active.config.cooldown;
const DAY = 86_400;
/** The most moves a day can make: the cooldown can never be shorter than one price update, so a day holds this many. */
export const MAX_MOVES_PER_DAY = Math.floor(DAY / MEAN_UPDATE_SECONDS);

/** "Rarely" (once a day) to "Often" (every price update), on a log scale. */
export function frequencyToStep(n: number): number {
  if (!(n >= 1)) return 0;
  return Math.round(Math.min(1, Math.log(n) / Math.log(MAX_MOVES_PER_DAY)) * STEPS);
}
export function stepToFrequency(step: number): number {
  return Math.min(MAX_MOVES_PER_DAY, Math.max(1, Math.round(Math.pow(MAX_MOVES_PER_DAY, step / STEPS))));
}

/**
 * The wait between moves, for every strategy and every preset: one price update. A newer price cannot be seen sooner, so
 * a shorter wait would change nothing, and a longer one is a choice for the Advanced fold. The daily limit alone sets
 * how often it may move.
 */
export const COOLDOWN_SECONDS = MEAN_UPDATE_SECONDS;

/**
 * Share held across all prices: from the smallest the vault accepts (one millionth, 0.0001%) to half the money, the point
 * where the floor would hold as much as the band, so the band stops being the strategy's main work.
 */
export const FLOOR_MIN_PCT = 1 / 10_000;
export const FLOOR_MAX_PCT = 50;
export function floorToStep(pct: number): number {
  return Math.round(Math.min(1, Math.max(0, pct / FLOOR_MAX_PCT)) * STEPS);
}
export function stepToFloor(step: number): number {
  return Math.max(FLOOR_MIN_PCT, (step / STEPS) * FLOOR_MAX_PCT);
}

const text = (n: number, digits: number) => String(parseFloat(n.toFixed(digits)));

/** Sets the band from a slider step; the trigger follows while it is the band edge. */
export function setBandStep(f: RuleForm, step: number): RuleForm {
  return editForm(f, "w", text(stepToBand(step), 2));
}

/** Sets how often it may move: the daily limit, with the wait between moves at its one rule, a price update. */
export function setFrequencyStep(f: RuleForm, step: number): RuleForm {
  return editForm(editForm(f, "max", String(stepToFrequency(step))), "wait", text(COOLDOWN_SECONDS / 60, 4));
}

export function setFloorStep(f: RuleForm, step: number): RuleForm {
  const pct = stepToFloor(step);
  return editForm(f, "floor", pct >= 1 ? text(pct, 1) : text(pct, 4));
}
