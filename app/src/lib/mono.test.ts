import assert from "node:assert/strict";
import test from "node:test";
import { splitNumbers } from "./mono.ts";

test("numbers are split out for mono, prose is left alone", () => {
  assert.deepEqual(splitNumbers("0.5 ETH + 1,059.00 USDC"), [
    { text: "0.5", num: true },
    { text: " ETH + ", num: false },
    { text: "1,059.00", num: true },
    { text: " USDC", num: false },
  ]);
  assert.deepEqual(splitNumbers("−5.7%").map((p) => p.num), [true]);
  assert.equal(splitNumbers("ETH2 stays").some((p) => p.num), false);
});
