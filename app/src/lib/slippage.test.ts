import assert from "node:assert/strict";
import test from "node:test";
import { minusBps, slippageBps } from "./slippage.ts";

test("slippage must sit inside the allowed band", () => {
  assert.equal(slippageBps("0"), null);
  assert.equal(slippageBps("0.05"), null);
  assert.equal(slippageBps("0.1"), 10);
  assert.equal(slippageBps("2"), 200);
  assert.equal(slippageBps("51"), null);
  assert.equal(slippageBps(""), null);
  assert.equal(slippageBps("abc"), null);
});

test("minimums are bigint and guard bad estimates", () => {
  assert.equal(minusBps(1_000_000, 200), 980_000n);
  assert.equal(minusBps(NaN, 200), null);
  assert.equal(minusBps(Infinity, 200), null);
  assert.equal(minusBps(-1, 200), null);
});
