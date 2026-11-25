import assert from "node:assert/strict";
import test from "node:test";
import { insideBand, priceFromSqrt, sqrtFromPriceX96 } from "./align-math.ts";
import { tradeLimit } from "./trader-math.ts";

const Q96 = 2n ** 96n;
/** About $4000 per ETH: 4e-9 USDC raw per wei. */
const oracle = (Q96 * 4n) / 1_000_000_000n;
const fees = { sell: 1950n, buy: 2500n };
const at = (ppm: bigint) => sqrtFromPriceX96((oracle * ppm) / 1_000_000n);
const within1 = (a: bigint, b: bigint) => assert.ok(a - b <= 1n && b - a <= 1n, `${a} is not within 1 of ${b}`);

test("selling ETH from the oracle price stops at the band's lower edge, on the sqrt scale", () => {
  const v = tradeLimit(sqrtFromPriceX96(oracle), oracle, fees, true);
  assert.notEqual(v, null);
  within1(priceFromSqrt(v!), (oracle * (1_000_000n - fees.buy)) / 1_000_000n);
});

test("buying ETH from the oracle price stops at the band's upper edge", () => {
  const v = tradeLimit(sqrtFromPriceX96(oracle), oracle, fees, false);
  assert.notEqual(v, null);
  within1(priceFromSqrt(v!), (oracle * 1_000_000n) / (1_000_000n - fees.sell));
});

test("both limits leave the pool inside the band, so a trade that runs to its limit never blocks forging", () => {
  for (const sellEth of [true, false]) {
    const v = tradeLimit(sqrtFromPriceX96(oracle), oracle, fees, sellEth);
    assert.equal(insideBand(v!, oracle, fees), true, sellEth ? "lower edge" : "upper edge");
  }
});

test("a pool already below the lower edge has no room to sell ETH into", () => {
  assert.equal(tradeLimit(at(990_000n), oracle, fees, true), null);
  // The other side still has room, all the way up to the upper edge.
  assert.notEqual(tradeLimit(at(990_000n), oracle, fees, false), null);
});

test("a pool already above the upper edge has no room to buy ETH into", () => {
  assert.equal(tradeLimit(at(1_010_000n), oracle, fees, false), null);
});

test("an oracle without a price gives no limit", () => {
  assert.equal(tradeLimit(sqrtFromPriceX96(oracle), 0n, fees, true), null);
  assert.equal(tradeLimit(sqrtFromPriceX96(oracle), 0n, fees, false), null);
});
