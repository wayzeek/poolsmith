import assert from "node:assert/strict";
import test from "node:test";
import { sparkDomain } from "./results.ts";

test("the spark range covers every row's strategy and holding lines, padded 8% each side", () => {
  const [lo, hi] = sparkDomain([{ strat: [1000, 1040], hold: [1000, 990] }, null, { strat: [1000, 950], hold: [1000, 1010] }]);
  // 950 to 1040 spans 90, so 8% is 7.2 each side.
  assert.ok(Math.abs(lo - (950 - 7.2)) < 1e-9, `got ${lo}`);
  assert.ok(Math.abs(hi - (1040 + 7.2)) < 1e-9, `got ${hi}`);
  assert.deepEqual(sparkDomain([null]), [900, 1100]);
});
