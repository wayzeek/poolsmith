import assert from "node:assert/strict";
import test from "node:test";
import { kindOf, styleLine } from "./meta.ts";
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

test("the style line says the band and when it moves back from the rules, and the trade-off of its width", () => {
  const line = styleLine(PRESETS.active.config);
  assert.match(line, /^Keeps your money in a narrow price band, about [\d.]+% either side of ETH's price, and moves it back when ETH is [\d.]+% from the middle\. /);
  assert.match(line, /falls behind faster when ETH moves a lot\.$/);
  assert.match(styleLine(PRESETS.calm.config), /wide price band.*copes better when ETH moves a lot\.$/);
  assert.match(styleLine(PRESETS.balanced.config), /medium price band.*In between on fees and on risk\.$/);
  // The trigger comes from the strategy's own rules, not from its preset.
  assert.match(styleLine({ ...PRESETS.active.config, trigger: 5000 }), /when ETH is 6\d?(\.\d)?% from the middle/);
});
