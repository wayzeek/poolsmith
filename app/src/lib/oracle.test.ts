import assert from "node:assert/strict";
import test from "node:test";
import { FRESH_AGE, freshUntilLanding } from "./oracle.ts";

test("a reading counts as fresh only if it stays inside one heartbeat until the transaction can land", () => {
  // One-day heartbeat and a 615-second window: the window is 7,118.06 millionths, rounded up to 7,119 of a heartbeat.
  assert.equal(freshUntilLanding(0, 86_400, 615), true);
  assert.equal(freshUntilLanding(FRESH_AGE - 7_119, 86_400, 615), true);
  assert.equal(freshUntilLanding(FRESH_AGE - 7_118, 86_400, 615), false);
  assert.equal(freshUntilLanding(FRESH_AGE, 86_400, 0), true);
});

test("with no heartbeat or no reading, the Poolsmith leg is not used", () => {
  assert.equal(freshUntilLanding(0, undefined, 615), false);
  assert.equal(freshUntilLanding(0, 0, 615), false);
  assert.equal(freshUntilLanding(Infinity, 86_400, 615), false);
});
