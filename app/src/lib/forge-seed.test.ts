import assert from "node:assert/strict";
import { test } from "node:test";
import { splitSeed } from "./forge-seed.ts";

// A pool at 3,000 USDC per ETH: 3000e6 raw USDC per 1e18 wei, deep.
const price = 3000e6 / 1e18;
const outside = { sqrt: Math.sqrt(price), liquidity: 1e18, fee: 450 };

test("ETH in: about half is swapped and the two sides end up worth the same", () => {
  const s = splitSeed({ mode: "eth", amountIn: 10n ** 18n, price, outside, slipBps: 50 })!;
  assert.ok(s);
  const half = 5e17;
  assert.ok(Math.abs(Number(s.swapIn) - half) / half < 0.01);
  assert.ok(Math.abs(s.eth * price - s.usdc) / s.usdc < 1e-6);
  assert.ok(s.minOut < BigInt(Math.floor(s.expectOut)));
  assert.ok(s.cost < 0.01);
});

test("USDC in: about half is swapped and the two sides end up worth the same", () => {
  const s = splitSeed({ mode: "usdc", amountIn: 1000_000000n, price, outside, slipBps: 50 })!;
  assert.ok(s);
  assert.ok(Math.abs(Number(s.swapIn) - 500_000000) / 500_000000 < 0.01);
  assert.ok(Math.abs(s.eth * price - s.usdc) / s.usdc < 1e-6);
});

test("no pool, no amount or no liquidity gives no split", () => {
  assert.equal(splitSeed({ mode: "eth", amountIn: 1n, price, outside: null, slipBps: 50 }), null);
  assert.equal(splitSeed({ mode: "eth", amountIn: 0n, price, outside, slipBps: 50 }), null);
  assert.equal(splitSeed({ mode: "eth", amountIn: 10n ** 18n, price, outside: { ...outside, liquidity: 0 }, slipBps: 50 }), null);
});

test("a swap too small to return anything gives no split", () => {
  assert.equal(splitSeed({ mode: "eth", amountIn: 1n, price, outside, slipBps: 50 }), null);
});
