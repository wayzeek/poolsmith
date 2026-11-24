import { test } from "node:test";
import assert from "node:assert/strict";
import { comparedText, liveForText, rankedText } from "./live-words.ts";

test("liveForText counts whole days, so the figure can be checked against the launch date", () => {
  assert.equal(liveForText(3600), "Live for less than a day");
  assert.equal(liveForText(86400), "Live for 1 day");
  assert.equal(liveForText(9.5 * 86400), "Live for 9 days");
});

test("rankedText and comparedText name the date or the first band move", () => {
  const d = Date.UTC(2026, 11, 2) / 1000;
  assert.equal(rankedText({ date: d }), "Ranked from 2 Dec");
  assert.equal(comparedText({ date: d }), "Compared with holding from 2 Dec");
  assert.equal(rankedText({ afterMove: true }), "Ranked after its first band move");
  assert.equal(comparedText({ afterMove: true }), "Compared with holding after its first band move");
  assert.equal(rankedText(null), null);
  assert.equal(comparedText(null), null);
});
