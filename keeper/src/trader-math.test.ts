import assert from "node:assert/strict";
import test from "node:test";
import { priceFromSqrt, sqrtFromPriceX96 } from "./align-math.ts";
import { BACKSTOP_E9, followLimit } from "./trader-math.ts";

const Q96 = 2n ** 96n;
/** About $4000 per ETH: 4e-9 USDC raw per wei. */
const oracle = (Q96 * 4n) / 1_000_000_000n;
const at = (ppm: bigint) => sqrtFromPriceX96((oracle * ppm) / 1_000_000n);
/** Within a billionth of `expected`, which covers the integer roots. */
const near = (actual: bigint, expected: bigint) =>
  assert.ok((actual > expected ? actual - expected : expected - actual) * 1_000_000_000n <= expected, `${actual} is not near ${expected}`);

test("the backstop is 5% either side of the oracle", () => {
  assert.equal(BACKSTOP_E9, 50_000_000n);
});

test("selling ETH moves the pool's price down by mainnet's move", () => {
  const v = followLimit(at(1_000_000n), oracle, 10_000_000n, true);
  assert.ok(v !== null && v < at(1_000_000n));
  near(priceFromSqrt(v), (oracle * 990_000n) / 1_000_000n);
});

test("buying ETH moves the pool's price up by mainnet's move", () => {
  const v = followLimit(at(1_000_000n), oracle, 10_000_000n, false);
  assert.ok(v !== null && v > at(1_000_000n));
  near(priceFromSqrt(v), (oracle * 1_010_000n) / 1_000_000n);
});

test("a move under a millionth still moves the limit", () => {
  const v = followLimit(at(1_000_000n), oracle, 200n, true);
  assert.ok(v !== null && v < at(1_000_000n));
  const up = followLimit(at(1_000_000n), oracle, 200n, false);
  assert.ok(up !== null && up > at(1_000_000n));
});

test("the move is taken from the pool's own price, not the oracle's", () => {
  const v = followLimit(at(1_030_000n), oracle, 10_000_000n, true);
  near(priceFromSqrt(v!), (oracle * 1_030_000n * 990_000n) / 10n ** 12n);
});

test("a move past the backstop stops at 5% from the oracle on either side", () => {
  assert.equal(followLimit(at(1_000_000n), oracle, 100_000_000n, true), at(950_000n));
  assert.equal(followLimit(at(1_000_000n), oracle, 100_000_000n, false), at(1_050_000n));
  // From 3% above, a 3% buy would reach 6.09%: clamped at 5%.
  assert.equal(followLimit(at(1_030_000n), oracle, 30_000_000n, false), at(1_050_000n));
});

test("a pool at or past the backstop on the trade's side has no room, but the other side does", () => {
  assert.equal(followLimit(at(950_000n), oracle, 10_000_000n, true), null);
  assert.equal(followLimit(at(940_000n), oracle, 10_000_000n, true), null);
  assert.notEqual(followLimit(at(940_000n), oracle, 10_000_000n, false), null);
  assert.equal(followLimit(at(1_050_000n), oracle, 10_000_000n, false), null);
  assert.equal(followLimit(at(1_060_000n), oracle, 10_000_000n, false), null);
  assert.notEqual(followLimit(at(1_060_000n), oracle, 10_000_000n, true), null);
});

test("no move, or no oracle price, gives no limit", () => {
  assert.equal(followLimit(at(1_000_000n), oracle, 0n, true), null);
  assert.equal(followLimit(at(1_000_000n), oracle, 0n, false), null);
  assert.equal(followLimit(at(1_000_000n), 0n, 10_000_000n, true), null);
  assert.equal(followLimit(at(1_000_000n), 0n, 10_000_000n, false), null);
});
