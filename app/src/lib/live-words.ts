import { usd } from "./copy.ts";
import { fmtDay } from "./format.ts";
import type { Ledger } from "./record.ts";

/** Why a strategy has no record yet: nobody has put money in, or there is no price to value it at. */
export const NO_DEPOSIT = "No one has deposited yet";
export const NO_PRICE = "Prices are not available right now, so figures cannot be shown";

/** When a strategy's ranking starts: on a date, after its first band move, or not yet known. */
export type RankedFrom = { date: number } | { afterMove: true } | null;

/** Age in whole days only, so the figure counts what a reader can check against the launch date; under a day reads "<1 day" like the other figures. */
export function daysText(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  if (days < 1) return "<1 day";
  return days === 1 ? "1 day" : `${days} days`;
}

export function liveForText(seconds: number): string {
  return `Live for ${daysText(seconds)}`;
}

function since(r: RankedFrom): string | null {
  if (!r) return null;
  return "date" in r ? `from ${fmtDay(r.date)}` : "after its first band move";
}

export function rankedText(r: RankedFrom): string | null {
  const s = since(r);
  return s && `Ranked ${s}`;
}

export function comparedText(r: RankedFrom): string | null {
  const s = since(r);
  return s && `Compared with holding ${s}`;
}

/** Whole dollars as the page shows them, rounding half away from zero like `usd`, and never a negative zero. */
const dollars = (x: number) => Math.sign(x) * Math.round(Math.abs(x)) || 0;

/** Signed whole dollars with a real minus sign; zero carries no sign. */
export function signedUsd(x: number): string {
  const d = dollars(x);
  return `${d < 0 ? "−" : d > 0 ? "+" : ""}${usd(Math.abs(d))}`;
}

/** A ledger in the whole dollars the page shows. */
export type ShownLedger = { worth: number; hold: number; diff: number; fees: number; band: number; cut: number };

/**
 * Rounds a ledger once, so the shown figures add up the way a reader checks them: the Difference is the shown worth
 * less the shown holding, and the band is what is left after the shown fees and cut (fees + band - cut = Difference).
 * Rounding each figure on its own can leave them a dollar apart.
 */
export function shownLedger(l: Ledger): ShownLedger {
  const worth = dollars(l.worth);
  const hold = dollars(l.hold);
  const fees = dollars(l.fees);
  const cut = dollars(l.cut);
  const diff = worth - hold;
  return { worth, hold, diff, fees, cut, band: diff + cut - fees };
}

/** Where the gap to holding came from, per $1,000: fees earned, what the band gained or lost by trading, and the cut. */
export function ledgerSentence(l: ShownLedger): string {
  const moved = l.band < 0 ? `lost ${usd(-l.band)} against holding` : `gained ${usd(l.band)} on holding`;
  return `The band earned ${usd(l.fees)} in fees and ${moved} by trading as ETH moved.${l.cut > 0 ? ` The creator's cut is ${usd(l.cut)}.` : ""}`;
}

/** Each week of a run as "26 Oct to 2 Nov", running to the next week's start and the last one to the run's end. */
export function weekRanges(starts: number[], end: number): { start: number; text: string }[] {
  return starts.map((start, i) => ({ start, text: `${fmtDay(start)} to ${fmtDay(starts[i + 1] ?? end)}` }));
}
