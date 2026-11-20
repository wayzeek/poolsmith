/** Product copy shared between pages, and the plain-English sentences that describe a set of rules. */

export const CUT_RULE =
  "The creator takes their cut of your gain over holding, only when you withdraw ahead, and only after any earlier shortfall is made back. Behind holding, you pay nothing.";
export const AUDIT = "Poolsmith's contracts are tested but not audited.";

export const usd = (n: number, d = 0) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const num = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Signed with a real minus sign, never a hyphen. */
export const sgn = (n: number, d = 1) => {
  const r = Number(n.toFixed(d));
  return (r < 0 ? "−" : r > 0 ? "+" : "") + Math.abs(r).toFixed(d);
};
/** A number trimmed to at most four decimals, no trailing zeros. */
export const trim = (n: number) => String(parseFloat(Number(n).toFixed(4)));

export const minutes = (m: number) => (m <= 0 ? "no time" : m < 60 ? `${trim(m)} minutes` : `${trim(m / 60)} hours`);
export const perDay = (n: number) => (n === 1 ? "at most once a day" : n === 2 ? "at most twice a day" : `at most ${n} times a day`);

/** The seven rules as the creator typed them: percentages, minutes and counts. */
export type TypedRules = { w: number; t: number; wait: number; max: number; floor: number; keeper: number; fee: number };
