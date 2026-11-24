import { fmtDay } from "./format.ts";

/** When a strategy's ranking starts: on a date, after its first band move, or not yet known. */
export type RankedFrom = { date: number } | { afterMove: true } | null;

/** Age in whole days only, so the figure counts what a reader can check against the launch date. */
export function liveForText(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  if (days < 1) return "Live for less than a day";
  return days === 1 ? "Live for 1 day" : `Live for ${days} days`;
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
