import assert from "node:assert/strict";
import test from "node:test";
import { hallmarkOf } from "./hallmark.ts";
import { charter, pctToTicks, ticksToPct, validate } from "./rules.ts";

test("hallmark matches the vault's hallmarkOf on anvil", () => {
  const h = hallmarkOf({
    halfWidth: 242,
    trigger: 242,
    cooldown: 2655,
    maxRebalancesPerDay: 1,
    floorShareE6: 100000,
    keeperShareE6: 50000,
    royaltyE6: 200000,
  });
  assert.equal(h, "0x0be171c7fb0ced8cf13e248e3cea1772b120ddca642ab70e092c57323ec33802");
});

test("percent and ticks round trip on the tick spacing", () => {
  assert.equal(pctToTicks(2.7) % 2, 0);
  assert.ok(Math.abs(ticksToPct(pctToTicks(2.7)) - 2.7) < 0.02);
  assert.equal(pctToTicks(0), 2);
  assert.equal(pctToTicks(0.001), 2);
});

test("charter reads as the design's example", () => {
  const c = charter({
    halfWidth: pctToTicks(2.7),
    trigger: pctToTicks(2.7),
    cooldown: 43 * 60,
    maxRebalancesPerDay: 1,
    floorShareE6: 100000,
    keeperShareE6: 50000,
    royaltyE6: 200000,
  });
  assert.equal(
    c.join(" "),
    "Keeps liquidity within ±2.7% of the oracle price, re-centres when the price reaches the edge, at most once a day and never within 43 minutes of the last move. 10% always sits full-range. Keepers are paid from 5% of fees. The smith earns 20% of any gain a depositor makes over holding.",
  );
});

test("validation mirrors the vault", () => {
  const ok = { halfWidth: 242, trigger: 2, cooldown: 0, maxRebalancesPerDay: 1, floorShareE6: 1, keeperShareE6: 999999, royaltyE6: 1000000 };
  assert.deepEqual(validate(ok), []);
  assert.equal(validate({ ...ok, trigger: 0 }).length, 1);
  assert.equal(validate({ ...ok, keeperShareE6: 1000000 }).length, 1);
});

test("a trigger beyond the edge says the price leaves the range first", () => {
  const base = { halfWidth: 242, trigger: 242, cooldown: 60, maxRebalancesPerDay: 1, floorShareE6: 100000, keeperShareE6: 0, royaltyE6: 0 };
  assert.match(charter({ ...base, trigger: 484 })[0], /leaves the range first/);
  assert.match(charter({ ...base, trigger: 120 })[0], /before it reaches the edge/);
  assert.match(charter(base)[0], /reaches the edge, at most/);
});
