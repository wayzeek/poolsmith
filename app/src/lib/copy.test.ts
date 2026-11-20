import assert from "node:assert/strict";
import test from "node:test";
import { sgn, summarySentences } from "./copy.ts";

test("signed numbers round before the sign, so noise reads as zero", () => {
  assert.equal(sgn(0.00001), "0.0");
  assert.equal(sgn(-0.04), "0.0");
  assert.equal(sgn(-5.66), "−5.7");
  assert.equal(sgn(3), "+3.0");
});

test("the rules read as exactly seven sentences", () => {
  const s = summarySentences({ w: 2.7, t: 2.7, wait: 42.5, max: 1, floor: 10, keeper: 0.0006, fee: 20 }, 2000);
  assert.equal(s.length, 7);
  assert.match(s[0], /±2\.7%.*\$1,946 to \$2,054/);
});
