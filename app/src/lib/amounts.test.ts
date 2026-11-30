import assert from "node:assert/strict";
import test from "node:test";
import { inputAmount, parseEth, parseUsdc } from "./amounts.ts";

test("only plain decimals parse, and nothing throws", () => {
  assert.equal(parseEth("0.05"), 50_000_000_000_000_000n);
  assert.equal(parseEth("0,5"), 500_000_000_000_000_000n);
  assert.equal(parseUsdc("106"), 106_000_000n);
  assert.equal(parseUsdc(".5"), 500_000n);
  for (const bad of ["1e3", "1e-3", "0x10", "", " ", "-1", "1.2.3", "abc", "1_000"]) assert.equal(parseEth(bad), null, bad);
});

test("an amount field is filled by rounding down, never above the raw amount", () => {
  assert.equal(inputAmount(12_345_678n, 6), "12.345678");
  assert.equal(inputAmount(12_345_678n, 6, 4), "12.3456");
  assert.equal(inputAmount(1_999_999_999_999_999_999n, 18), "1.999999");
  assert.equal(inputAmount(5_000_000n, 6), "5");
  assert.equal(inputAmount(0n, 18), "0");
  assert.ok(parseUsdc(inputAmount(12_345_678n, 6, 4))! <= 12_345_678n);
});
