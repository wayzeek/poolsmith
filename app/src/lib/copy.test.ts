import assert from "node:assert/strict";
import test from "node:test";
import { sgn } from "./copy.ts";

test("signed numbers round before the sign, so noise reads as zero", () => {
  assert.equal(sgn(0.00001), "0.0");
  assert.equal(sgn(-0.04), "0.0");
  assert.equal(sgn(-5.66), "−5.7");
  assert.equal(sgn(3), "+3.0");
});
