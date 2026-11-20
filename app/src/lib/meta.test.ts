import assert from "node:assert/strict";
import test from "node:test";
import { kindOf } from "./meta.ts";
import { shownChange } from "./results.ts";
import { PRESETS } from "./rules-form.ts";
import type { StrategyView } from "./stats.ts";

test("a strategy is called by the preset its band is closest to, in the same words as Forge", () => {
  const c = (h: number) => ({ ...PRESETS.active.config, halfWidth: h });
  assert.equal(kindOf(c(PRESETS.active.config.halfWidth)), "Active");
  assert.equal(kindOf(c(PRESETS.balanced.config.halfWidth)), "Balanced");
  assert.equal(kindOf(c(PRESETS.calm.config.halfWidth)), "Calm");
  assert.equal(kindOf(c(2000)), "Calm");
});

test("the change shown is live once there is a week of record, otherwise the replay, otherwise open positions", () => {
  const v = (weeks: number, changePct: number | null) => ({ weeks, changePct }) as StrategyView;
  const rp = { changePct: -12.2 } as never;
  assert.deepEqual(shownChange(v(1, 3), rp), { pct: 3, source: "live" });
  assert.deepEqual(shownChange(v(0, 3), rp), { pct: -12.2, source: "replay" });
  assert.deepEqual(shownChange(v(0, 3), null), { pct: 3, source: "live" });
  assert.equal(shownChange(v(0, null), null), null);
});
