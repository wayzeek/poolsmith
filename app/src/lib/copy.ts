/** Product copy shared between pages, and the plain-English sentences that describe a set of rules. */
import { fmtPct } from "./format.ts";

export const CUT_RULE =
  "Each depositor has their own record against holding. When you withdraw, the creator takes their percentage of the gain over holding on the part you take out, and only once any earlier shortfall has been made back. So you never pay twice for the same gain, and you pay nothing while you are behind.";
export const AUDIT = "Poolsmith's contracts are tested but not audited.";
export const CUT_SHORT =
  "the creator's percentage of your gain over holding, taken when you withdraw, once earlier shortfalls are made back; zero while you are behind.";
export const HALLMARK_GLOSS = "A hallmark is a stamp made from a strategy's exact rules: the same rules always give the same stamp.";

export const usd = (n: number, d = 0) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const num = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Signed with a real minus sign, never a hyphen. */
export const sgn = (n: number, d = 1) => {
  const r = Number(n.toFixed(d));
  return (r < 0 ? "−" : r > 0 ? "+" : "") + Math.abs(r).toFixed(d);
};
/** A number trimmed to at most four decimals, no trailing zeros. */
export const trim = (n: number) => String(parseFloat(Number(n).toFixed(4)));

export const minutes = (m: number) => (m <= 0 ? "no waiting time" : m < 60 ? `${trim(m)} minutes` : `${trim(m / 60)} hours`);
export const perDay = (n: number) => (n === 1 ? "at most once a day" : n === 2 ? "at most twice a day" : `at most ${n} times a day`);

/** The seven rules as the creator typed them: percentages, minutes and counts. */
export type TypedRules = { w: number; t: number; wait: number; max: number; floor: number; keeper: number; fee: number };

/** Exactly seven rules, one sentence each, with the band priced around today's ETH price. */
export function summarySentences(r: TypedRules, ethPrice: number): string[] {
  const lo = ethPrice * (1 - r.w / 100);
  const hi = ethPrice * (1 + r.w / 100);
  const edge =
    r.t > r.w
      ? " That is beyond the edge of the band, so ETH leaves the band first and your money earns nothing until the move."
      : r.t < r.w
        ? " That is before ETH reaches the edge of the band, so it moves back more often."
        : " That is when ETH reaches the edge of the band.";
  return [
    `Price band: earns fees while ETH stays within ±${fmtPct(r.w)}% of today's price, ${usd(lo)} to ${usd(hi)}.`,
    `Moves back to the current price when ETH is ${fmtPct(r.t)}% off centre.${edge}`,
    `Waits at least ${minutes(r.wait)} between moves.`,
    `Moves ${perDay(r.max)}.`,
    `${fmtPct(r.floor)}% of the money is always spread across all prices.`,
    `${fmtPct(r.keeper)}% of the fees pay the gas of those moves, to whoever triggers them.`,
    `You are paid ${fmtPct(r.fee)}% of the gain over holding on what a depositor withdraws, once earlier shortfalls are made back. Nothing while they are behind.`,
  ];
}
