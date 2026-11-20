import assert from "node:assert/strict";
import test from "node:test";
import { looksPushed } from "./pushed.ts";

const fees = { sell: 195, buy: 195 };

test("a pool within the oracle's lag plus fees is not flagged", () => {
  assert.equal(looksPushed(2000 * 1.004, 2000, fees), false);
  assert.equal(looksPushed(2000 * 0.996, 2000, fees), false);
});

test("a pool beyond the oracle's lag plus fees is flagged on either side", () => {
  assert.equal(looksPushed(2000 * 1.006, 2000, fees), true);
  assert.equal(looksPushed(2000 * 0.994, 2000, fees), true);
});

test("without fees the check cannot judge and does not block", () => {
  assert.equal(looksPushed(2000 * 1.5, 2000, null), false);
});

test("each side of the band uses its own fee", () => {
  // A 1% ask fee widens only the lower edge: a pool 0.9% below the oracle is still within lag plus that fee.
  const askHeavy = { sell: 0, buy: 10_000 };
  assert.equal(looksPushed(2000 * 0.991, 2000, askHeavy), false);
  assert.equal(looksPushed(2000 * 1.006, 2000, askHeavy), true);
});
