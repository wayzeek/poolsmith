import { test } from "node:test";
import assert from "node:assert/strict";
import { EXPLAIN } from "./explain.ts";

test("explanations repeat the figure the box shows", () => {
  assert.match(EXPLAIN.safety(17.5), /^17\.5% of the money/);
  assert.match(EXPLAIN.gas(0.0004), / 0\.0004% of the fees/);
  assert.match(EXPLAIN.trigger(3.7999), /puts ETH 3\.8% from/);
  assert.match(EXPLAIN.cut(15, true), /^You get 15% .* You get nothing while/);
  assert.match(EXPLAIN.cut(20, false), /^The creator gets 20% .* Nothing while/);
});

test("explanations count in words that match the number", () => {
  assert.match(EXPLAIN.moves(1), /at most 1 time a day/);
  assert.match(EXPLAIN.moves(4), /at most 4 times a day/);
  assert.match(EXPLAIN.wait(1), /At least 1 minute between/);
  assert.match(EXPLAIN.wait(0.4), /At least less than a minute between/);
  assert.equal(EXPLAIN.wait(0), "No pause between two moves.");
});

test("a half-typed box keeps the meaning without a number", () => {
  for (const s of [EXPLAIN.safety(NaN), EXPLAIN.gas(NaN), EXPLAIN.trigger(NaN), EXPLAIN.cut(NaN, true), EXPLAIN.moves(NaN), EXPLAIN.wait(NaN)]) {
    assert.doesNotMatch(s, /NaN/);
  }
});
