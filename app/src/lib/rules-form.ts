import type { ConfigData } from "./types.ts";
import { fmtPct } from "./format.ts";
import { pctToE6, pctToTicks, ticksToPct, validate, type Rules } from "./rules.ts";
import type { TypedRules } from "./copy.ts";

export const RULE_KEYS = ["w", "t", "wait", "max", "floor", "keeper", "fee"] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

/**
 * The create form's state: the strings in the boxes, plus the exact tick values of a starting point. A preset's band
 * is 264 ticks, which shows as 2.7%, and 2.7% alone would round to 266 ticks and a different hallmark, so the ticks
 * are kept until the creator edits that box.
 */
export type RuleForm = {
  values: Record<RuleKey, string>;
  exact: { w?: number; t?: number };
  /** While true the trigger follows the band edge, as in the demo strategies; typing a trigger of its own turns it off. */
  tFollows: boolean;
};

const pctText = (ticks: number) => fmtPct(ticksToPct(ticks));

export function formFromConfig(c: ConfigData): RuleForm {
  return {
    values: {
      w: pctText(c.halfWidth),
      t: pctText(c.trigger),
      wait: String(parseFloat((c.cooldown / 60).toFixed(4))),
      max: String(c.maxRebalancesPerDay),
      floor: String(c.floorShareE6 / 10_000),
      keeper: String(c.keeperShareE6 / 10_000),
      fee: String(c.royaltyE6 / 10_000),
    },
    exact: { w: c.halfWidth, t: c.trigger },
    tFollows: c.trigger === c.halfWidth,
  };
}

/** Editing a box drops that box's exact ticks; a band edit carries the trigger along while it follows the band. */
export function editForm(f: RuleForm, key: RuleKey, value: string): RuleForm {
  const exact = { ...f.exact };
  const values = { ...f.values, [key]: value };
  let tFollows = f.tFollows;
  if (key === "w") {
    delete exact.w;
    if (tFollows) {
      values.t = value;
      delete exact.t;
    }
  }
  if (key === "t") {
    delete exact.t;
    tFollows = false;
  }
  return { values, exact, tFollows };
}

/** A decimal typed by a person, with a comma accepted; NaN for empty or not a number. */
export function parseNum(s: string): number {
  const t = s.trim().replace(",", ".");
  if (t === "") return NaN;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}

export type ParsedForm = {
  typed: TypedRules;
  errors: Partial<Record<RuleKey, string>>;
  /** The vault's configuration when every box is valid. */
  rules: Required<Rules> | null;
};

export function parseForm(f: RuleForm): ParsedForm {
  const v = f.values;
  const typed: TypedRules = {
    w: parseNum(v.w),
    t: parseNum(v.t),
    wait: parseNum(v.wait),
    max: parseNum(v.max),
    floor: parseNum(v.floor),
    keeper: parseNum(v.keeper),
    fee: parseNum(v.fee),
  };
  const e: Partial<Record<RuleKey, string>> = {};
  if (!(typed.w > 0 && typed.w < 100)) e.w = "Enter a width above 0% and below 100%.";
  if (!(typed.t >= 0.02)) e.t = "Enter at least 0.02%, the smallest step the pool allows.";
  if (!(typed.wait >= 0)) e.wait = "Enter 0 or more minutes.";
  if (!(typed.max >= 1 && Number.isInteger(typed.max) && typed.max <= 65535)) e.max = "Allow at least one move a day, as a whole number.";
  if (!(typed.floor > 0 && typed.floor <= 100)) e.floor = "Enter a share above 0% and up to 100%.";
  if (!(typed.keeper >= 0 && typed.keeper < 100)) e.keeper = "Enter 0% or more, and under 100%, so depositors keep part of every fee.";
  if (!(typed.fee >= 0 && typed.fee <= 100)) e.fee = "Enter a cut between 0% and 100%.";
  if (Object.keys(e).length) return { typed, errors: e, rules: null };
  const rules: Required<Rules> = {
    halfWidth: f.exact.w ?? pctToTicks(typed.w),
    trigger: f.exact.t ?? pctToTicks(typed.t),
    cooldown: Math.round(typed.wait * 60),
    maxRebalancesPerDay: typed.max,
    floorShareE6: pctToE6(typed.floor),
    keeperShareE6: pctToE6(typed.keeper),
    royaltyE6: pctToE6(typed.fee),
  };
  // The vault's own bounds are the last word, so a form that passes here cannot revert on InvalidConfig.
  const problems = validate(rules);
  if (problems.length) {
    const map: Record<string, RuleKey> = { width: "w", trigger: "t", max: "max", cooldown: "wait", floor: "floor", keeper: "keeper", royalty: "fee" };
    for (const p of problems) e[map[p.field] ?? "w"] = p.message;
    return { typed, errors: e, rules: null };
  }
  return { typed, errors: {}, rules };
}

/**
 * The starting points offered on Create. Calm and Active are the two demo strategies' settings
 * (data/replay-2026-11-09-settings.json): ±1 week and ±1 day of ETH's typical movement, measured over the 30 days
 * before the replayed week.
 *
 * Balanced sits between them. A band's width grows with the square root of the time it covers, so the middle of ±1 day
 * and ±1 week is the geometric mean of the two widths, sqrt(264 x 684) = 424.9 ticks, taken as 424, the even number
 * below (the vault wants multiples of the tick spacing), about 2.6 days of movement. The two settings the demo only
 * varies to make the strategies differ (the share held across all prices, 10% and 25%, and the creator's cut, 20% and
 * 10%) take their midpoints, 17.5% and 15%. The keeper share, calibrated at 6 and 5 millionths of fees, takes 6 (5.5
 * rounds up). The trigger is the band edge, the cooldown the mean Chainlink update interval (2550 s) and the daily
 * limit one move, as in both demo settings. All three may move once a day at most: the demo's own rule for the daily
 * limit, the number of band exits a day (volatility squared over the half-width squared, rounded up), is 1 for every one
 * of these bands, so the presets differ in how far the band reaches, not in how often they are allowed to move.
 */
export const PRESETS = {
  calm: {
    label: "Calm",
    from: "Steady ETH",
    line: "A wide band, so it rarely needs to move back. Earns fewer fees, copes better when ETH moves a lot.",
    config: { halfWidth: 684, trigger: 684, cooldown: 2550, maxRebalancesPerDay: 1, floorShareE6: 250000, keeperShareE6: 5, royaltyE6: 100000 } satisfies ConfigData,
  },
  balanced: {
    label: "Balanced",
    from: null,
    line: "In between: a medium band that needs to move back now and then.",
    config: { halfWidth: 424, trigger: 424, cooldown: 2550, maxRebalancesPerDay: 1, floorShareE6: 175000, keeperShareE6: 6, royaltyE6: 150000 } satisfies ConfigData,
  },
  active: {
    label: "Active",
    from: "Active ETH",
    line: "A narrow band that follows the price, so it needs to move back more. Earns more fees, gives back more when ETH moves a lot.",
    config: { halfWidth: 264, trigger: 264, cooldown: 2550, maxRebalancesPerDay: 1, floorShareE6: 100000, keeperShareE6: 6, royaltyE6: 200000 } satisfies ConfigData,
  },
} as const;
export type PresetKey = keyof typeof PRESETS;
