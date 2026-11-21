import assert from "node:assert/strict";
import test from "node:test";
import { insideBand } from "./band.ts";

const Q96 = 2n ** 96n;

function isqrt(n: bigint): bigint {
  let r = n;
  let y = (r + 1n) / 2n;
  while (y < r) {
    r = y;
    y = (r + n / r) / 2n;
  }
  return r;
}

/** The Q96 sqrt price of a Q96 price. */
const sqrtOf = (priceX96: bigint) => isqrt(priceX96 * Q96);
/** 4e-9 USDC raw per wei, about $4000 per ETH. */
const oracle = (Q96 * 4n) / 1_000_000_000n;
/** The sqrt price of the oracle price scaled by `ppm` millionths. */
const scaled = (ppm: bigint) => sqrtOf((oracle * ppm) / 1_000_000n);
const fees = { sell: 1950, buy: 1950 };

test("a pool at the oracle price is inside", () => {
  assert.equal(insideBand(sqrtOf(oracle), oracle, fees), true);
});

test("just inside either fee edge passes and just outside fails", () => {
  assert.equal(insideBand(scaled(1_001_900n), oracle, fees), true);
  assert.equal(insideBand(scaled(1_002_100n), oracle, fees), false);
  assert.equal(insideBand(scaled(998_200n), oracle, fees), true);
  assert.equal(insideBand(scaled(998_000n), oracle, fees), false);
});

test("each edge uses its own fee", () => {
  const askHeavy = { sell: 0, buy: 10_000 };
  assert.equal(insideBand(scaled(991_000n), oracle, askHeavy), true);
  assert.equal(insideBand(scaled(1_000_100n), oracle, askHeavy), false);
});

test("the edges are inclusive, with the contract's integer rounding", () => {
  // Price 1e12 (Q96) with a 1000 ppm buy fee puts the lower edge at exactly 999e9. A pool whose floored price equals it is inside.
  const q = 1_000_000_000_000n;
  const edge = (q * 999_000n) / 1_000_000n;
  let s = isqrt(edge * Q96);
  while ((s * s) / Q96 < edge) s += 1n;
  while ((s * s) / Q96 >= edge) s -= 1n;
  // s is now the largest sqrt whose price is below the edge, s + 1 the smallest at or above it.
  assert.equal(insideBand(s, q, { sell: 0, buy: 1000 }), false);
  assert.ok(((s + 1n) * (s + 1n)) / Q96 >= edge);
  assert.equal(insideBand(s + 1n, q, { sell: 0, buy: 1000 }), true);
});

test("a fee of a hundred percent or more is never inside", () => {
  assert.equal(insideBand(sqrtOf(oracle), oracle, { sell: 1_000_000, buy: 0 }), false);
});
