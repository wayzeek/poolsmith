import assert from "node:assert/strict";
import test from "node:test";
import { fallingWeekText, fallingWeeks } from "./market.ts";
import type { RunSummary, WeekFigures } from "./replay.ts";

const wk = (vsHoldingPct: number) => ({ vsHoldingPct }) as WeekFigures;
// The replay run of 26 Oct 2026: ETH fell in every week, but in the first week every strategy beat holding.
const run = {
  weekStarts: [1, 2, 3],
  ethPrice: [4000, 3900, 3640, 3300],
  ethMovePct: [],
  strategies: {
    "Active ETH": { weeks: [wk(2.95), wk(-6.53), wk(-5.61)], total: wk(-9.17), royalty: 0 },
    "Balanced ETH": { weeks: [wk(2.37), wk(-4.69), wk(-5.83)], total: wk(-8.12), royalty: 0 },
    "Steady ETH": { weeks: [wk(1.69), wk(-1.0), wk(-5.46)], total: wk(-4.82), royalty: 0 },
  },
} as RunSummary;

test("only weeks where ETH fell and every strategy trailed holding count, with this strategy's place in each", () => {
  assert.deepEqual(
    fallingWeeks(run, "Steady ETH").map((w) => [w.start, w.rank, w.of]),
    [[2, 1, 3], [3, 1, 3]],
  );
  assert.deepEqual(fallingWeeks(run, "Active ETH").map((w) => w.rank), [3, 2]);
  assert.deepEqual(fallingWeeks(run, "Nobody"), []);
  const w = fallingWeeks(run, "Steady ETH")[0];
  assert.ok(Math.abs(w.ethPct - (3640 / 3900 - 1) * 100) < 1e-9);
});

test("a rising week, or one where some strategy beat holding, is left out", () => {
  const up = { ...run, ethPrice: [4000, 4100, 4200, 3300] } as RunSummary;
  assert.deepEqual(fallingWeeks(up, "Steady ETH").map((w) => w.start), [3]);
});

test("the sentence names the fall, who it is compared with, and the place, in plain words", () => {
  const base = { start: 0, ethPct: -6.66, of: 3 };
  assert.equal(fallingWeekText({ ...base, rank: 1 }), "ETH fell 6.7% and all 3 backtested strategies trailed holding. This one trailed the least.");
  assert.equal(fallingWeekText({ ...base, rank: 2 }), "ETH fell 6.7% and all 3 backtested strategies trailed holding. This one came 2nd.");
  assert.equal(fallingWeekText({ ...base, rank: 3 }), "ETH fell 6.7% and all 3 backtested strategies trailed holding. This one trailed the most.");
});
