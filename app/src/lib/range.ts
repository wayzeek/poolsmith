/**
 * The price-range picker's maths. A strategy's band is `halfWidth` ticks either side of the current price (the vault
 * re-centres on the price), so the two handles always move together: dragging either one sets the same half-width.
 * A tick is a 0.01% step of price, and the vault wants half-widths in multiples of the tick spacing.
 */
import { TICK_SPACING } from "./rules.ts";
import { fmtPct } from "./format.ts";

const LN_TICK = Math.log(1.0001);

/** The prices of the band's lower and upper edge around `today`. */
export function bandPrices(today: number, halfWidth: number): { low: number; high: number } {
  return { low: today * Math.pow(1.0001, -halfWidth), high: today * Math.pow(1.0001, halfWidth) };
}

/** The half-width, in tick-spacing multiples of at least one spacing, that puts an edge at `price`. */
export function halfWidthAt(today: number, price: number): number {
  if (!(today > 0) || !(price > 0)) return TICK_SPACING;
  const raw = Math.abs(Math.log(price / today)) / LN_TICK;
  return Math.max(TICK_SPACING, Math.round(raw / TICK_SPACING) * TICK_SPACING);
}

/** One step wider (`+1`) or narrower (`-1`): one tick spacing, never below one. */
export function stepHalfWidth(halfWidth: number, direction: 1 | -1, steps = 1): number {
  return Math.max(TICK_SPACING, halfWidth + direction * steps * TICK_SPACING);
}

/** How far a price is from today's, in percent, signed. */
export function percentFrom(today: number, price: number): number {
  return (price / today - 1) * 100;
}

/**
 * The picker's limits, the same ones the band slider had: a quarter of a day of ETH movement at the narrow end and thirty
 * days at the wide end. ETH's typical daily movement over the 30 days before the replay run
 * (data/replay-run-2026-10-26-settings.json) is 2.38%, and a band of N days is that times the square root of N, which is how
 * the demo bands were set (Active is one day, Steady is one week). Thirty days is the window that volatility is measured
 * over, so a wider band says more than the measurement can back; a quarter day is tighter than Active, where a band
 * stops being worth moving. The vault accepts any width, so these only keep the picker useful, and typed values outside
 * them are refused with a message, never silently changed.
 */
export const DAILY_VOLATILITY = 0.02376928723318284;
const ticksForDays = (days: number) => Math.round(((DAILY_VOLATILITY * Math.sqrt(days)) / LN_TICK) / TICK_SPACING) * TICK_SPACING;
export const BAND_MIN_TICKS = ticksForDays(0.25);
export const BAND_MAX_TICKS = ticksForDays(30);

export const clampHalfWidth = (h: number) => Math.min(BAND_MAX_TICKS, Math.max(BAND_MIN_TICKS, h));

/** How far an edge sits below and above today's price for a half-width, in percent. The two differ a little: ticks are a ratio. */
export function sidePct(halfWidth: number): { down: number; up: number } {
  return { down: (1 - Math.pow(1.0001, -halfWidth)) * 100, up: (Math.pow(1.0001, halfWidth) - 1) * 100 };
}

/** "±2.7%" when both sides read the same, otherwise the two real numbers: "−2.6% / +2.7%". */
export function bandLabel(halfWidth: number): string {
  const { down, up } = sidePct(halfWidth);
  const d = fmtPct(down);
  const u = fmtPct(up);
  return d === u ? `±${u}%` : `−${d}% / +${u}%`;
}

/**
 * Before fees, how a band's money compares with holding after ETH moves `movePct` percent with the band left in place,
 * in percent. Standard concentrated-liquidity value for a band centred on today's price (P0 = 1, liquidity 1): inside
 * the band the money is worth 2√P − √Pa − P/√Pb; past an edge it is all one token and stops changing with price; holding
 * what went in is worth x0·P + y0.
 */
export function vsHoldingAfterMove(halfWidth: number, movePct: number): number {
  const sa = Math.pow(1.0001, -halfWidth / 2);
  const sb = Math.pow(1.0001, halfWidth / 2);
  const x0 = 1 - 1 / sb;
  const y0 = 1 - sa;
  const p = 1 + movePct / 100;
  const sp = Math.min(sb, Math.max(sa, Math.sqrt(p)));
  const band = sp >= sb ? sb - sa : sp <= sa ? p * (1 / sa - 1 / sb) : 2 * sp - sa - (sp * sp) / sb;
  return (band / (x0 * p + y0) - 1) * 100;
}
