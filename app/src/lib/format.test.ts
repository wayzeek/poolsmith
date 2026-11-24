import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtPct, fmtSignedPct } from "./format.ts";

test("fmtPct keeps one decimal below 100%, so a setting reads the same everywhere", () => {
  assert.equal(fmtPct(17.5), "17.5");
  assert.equal(fmtPct(18), "18");
  assert.equal(fmtPct(12.34), "12.3");
  assert.equal(fmtPct(150.4), "150");
  assert.equal(fmtPct(0.05), "0.05");
});

test("fmtSignedPct carries its sign and unit", () => {
  assert.equal(fmtSignedPct(-12.34), "−12.3%");
  assert.equal(fmtSignedPct(2.5), "+2.5%");
});
