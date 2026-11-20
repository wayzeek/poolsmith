import { fmtDuration, fmtPct } from "./format.ts";

/** Pool tick spacing; the vault only accepts range widths that are multiples of it. */
export const TICK_SPACING = 2;

export type Rules = {
  halfWidth: number;
  trigger: number;
  cooldown: number;
  maxRebalancesPerDay: number;
  floorShareE6: number;
  /** Absent in older replay settings files, in which case the keeper sentence is left out. */
  keeperShareE6?: number;
  royaltyE6: number;
};

const LN_TICK = Math.log(1.0001);

/** Upward price move that a half-width of `ticks` allows: 1.0001^ticks - 1, as a percentage. */
export function ticksToPct(ticks: number): number {
  return (Math.pow(1.0001, ticks) - 1) * 100;
}

/** Nearest tick-spacing multiple for a percentage move, never below one spacing. */
export function pctToTicks(pct: number): number {
  if (!Number.isFinite(pct) || pct <= 0) return TICK_SPACING;
  const raw = Math.log(1 + pct / 100) / LN_TICK;
  return Math.max(TICK_SPACING, Math.round(raw / TICK_SPACING) * TICK_SPACING);
}

export function pctToE6(pct: number): number {
  return Math.round(pct * 10_000);
}

function frequency(n: number): string {
  if (n === 1) return "at most once a day";
  if (n === 2) return "at most twice a day";
  return `at most ${n} times in any 24 hours`;
}

/** The rules as sentences, the way the charter shows them. */
export function charter(r: Rules): string[] {
  const width = fmtPct(ticksToPct(r.halfWidth));
  const trigger =
    r.trigger === r.halfWidth
      ? "re-centres when the price reaches the edge"
      : r.trigger > r.halfWidth
        ? `re-centres only once the price is ${fmtPct(ticksToPct(r.trigger))}% from the centre, so the price leaves the range first`
        : `re-centres when the price drifts ${fmtPct(ticksToPct(r.trigger))}% from the centre, before it reaches the edge`;
  const cooldown =
    r.cooldown > 0
      ? `, ${frequency(r.maxRebalancesPerDay)} and never within ${fmtDuration(r.cooldown)} of the last move.`
      : `, ${frequency(r.maxRebalancesPerDay)}, with no waiting time between moves.`;
  const out = [`Keeps liquidity within ±${width}% of the oracle price, ${trigger}${cooldown}`];
  out.push(`${fmtPct(r.floorShareE6 / 10_000)}% always sits full-range.`);
  if (r.keeperShareE6 !== undefined) {
    out.push(
      r.keeperShareE6 > 0
        ? `Keepers are paid from ${fmtPct(r.keeperShareE6 / 10_000)}% of fees.`
        : "No fees are set aside to pay keepers.",
    );
  }
  const royalty = r.royaltyE6 / 10_000;
  out.push(
    royalty === 0
      ? "The smith takes no royalty."
      : `The smith earns ${fmtPct(royalty)}% of any gain a depositor makes over holding.`,
  );
  return out;
}

/** One line for lists. */
export function summary(r: Rules): string {
  const w = fmtPct(ticksToPct(r.halfWidth));
  return `±${w}% range, ${fmtPct(r.royaltyE6 / 10_000)}% royalty, ${fmtPct(r.floorShareE6 / 10_000)}% full-range`;
}

export type Problem = { field: string; message: string };

/** The same bounds the vault enforces, so a bad configuration is caught before a transaction. */
export function validate(r: Rules): Problem[] {
  const p: Problem[] = [];
  if (r.halfWidth <= 0 || r.halfWidth % TICK_SPACING !== 0 || r.halfWidth >= 887272)
    p.push({ field: "width", message: "The range width must be above 0% and below the whole pool." });
  if (r.trigger < TICK_SPACING) p.push({ field: "trigger", message: "The trigger must be at least one tick spacing (0.02%)." });
  if (r.maxRebalancesPerDay < 1 || !Number.isInteger(r.maxRebalancesPerDay) || r.maxRebalancesPerDay > 65535)
    p.push({ field: "max", message: "Allow at least one rebalance per 24 hours." });
  if (r.cooldown < 0 || !Number.isInteger(r.cooldown) || r.cooldown > 4294967295)
    p.push({ field: "cooldown", message: "The cooldown must be a whole number of seconds, zero or more." });
  if (r.floorShareE6 <= 0 || r.floorShareE6 > 1_000_000)
    p.push({ field: "floor", message: "The floor share must be above 0% and at most 100%." });
  if ((r.keeperShareE6 ?? 0) < 0 || (r.keeperShareE6 ?? 0) >= 1_000_000)
    p.push({ field: "keeper", message: "The keeper share must be below 100%, so depositors keep part of every fee." });
  if (r.royaltyE6 < 0 || r.royaltyE6 > 1_000_000)
    p.push({ field: "royalty", message: "The royalty must be between 0% and 100%." });
  return p;
}
