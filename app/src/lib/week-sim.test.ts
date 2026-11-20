import assert from "node:assert/strict";
import test from "node:test";
import { simulateWeek, priceOfTick } from "./week-sim.ts";

const H = 3600;
const times = (n: number) => Array.from({ length: n }, (_, i) => i * H);
// a price p percent above 1000
const up = (p: number) => 1000 * (1 + p / 100);
const rules = { halfWidth: 200, trigger: 200, cooldown: 0, maxRebalancesPerDay: 6 }; // ±2.02% band

test("a flat price never moves and stays inside the band the whole time", () => {
  const r = simulateWeek(Array(10).fill(1000), times(10), rules);
  assert.equal(r.moves.length, 0);
  assert.equal(r.insideShare, 1);
  assert.equal(r.longestOutside, 0);
});

test("a move past the trigger re-centres once, and the sample that left the band counts as outside", () => {
  const r = simulateWeek([1000, 1000, up(5), up(5), up(5)], times(5), rules);
  assert.deepEqual(r.moves.map((m) => m.index), [2]);
  assert.equal(r.insideShare, 4 / 5);
  assert.equal(r.longestOutside, H);
  // after the move the band is centred on the new price
  assert.ok(Math.abs(priceOfTick((r.bandLower[3] + r.bandUpper[3]) / 2) - up(5)) / up(5) < 0.0003);
});

test("a trigger beyond the band edge lets the price stay out until it is far enough", () => {
  const r = simulateWeek([1000, up(3), up(3), up(3), up(6), up(6)], times(6), { ...rules, trigger: 500 });
  assert.deepEqual(r.moves.map((m) => m.index), [4]);
  assert.equal(r.longestOutside, 4 * H);
});

test("the cooldown holds a move back until it has passed", () => {
  const r = simulateWeek([1000, up(5), up(5), up(5), up(5)], times(5), { ...rules, cooldown: 3 * H });
  assert.deepEqual(r.moves.map((m) => m.index), [3]);
});

test("the daily limit counts the forge and blocks a second move inside 24 hours", () => {
  const path = [1000, up(5), up(10), up(15), up(20)];
  assert.equal(simulateWeek(path, times(5), { ...rules, maxRebalancesPerDay: 1 }).moves.length, 0);
  assert.equal(simulateWeek(path, times(5), { ...rules, maxRebalancesPerDay: 2 }).moves.length, 1);
  // 25 hours later the first slot is free again
  const long = [1000, up(5), ...Array(23).fill(up(5)), up(10)];
  const r = simulateWeek(long, times(long.length), { ...rules, maxRebalancesPerDay: 1 });
  assert.deepEqual(r.moves.map((m) => m.index), [24]);
});

test("an empty path gives an empty result", () => {
  assert.equal(simulateWeek([], [], rules).insideShare, 0);
});
