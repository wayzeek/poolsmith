import assert from "node:assert/strict";
import test from "node:test";
import { parseEth, parseUsdc } from "./amounts.ts";

test("only plain decimals parse, and nothing throws", () => {
  assert.equal(parseEth("0.05"), 50_000_000_000_000_000n);
  assert.equal(parseEth("0,5"), 500_000_000_000_000_000n);
  assert.equal(parseUsdc("106"), 106_000_000n);
  assert.equal(parseUsdc(".5"), 500_000n);
  for (const bad of ["1e3", "1e-3", "0x10", "", " ", "-1", "1.2.3", "abc", "1_000"]) assert.equal(parseEth(bad), null, bad);
});
