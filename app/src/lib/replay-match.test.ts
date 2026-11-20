import assert from "node:assert/strict";
import test from "node:test";
import { replayFor } from "./replay-match.ts";
import { PRESETS } from "./rules-form.ts";
import { exampleSeries, shownResult, sparkDomain } from "./results.ts";
import type { ReplayData, ReplaySettings } from "./replay.ts";
import type { StrategyView } from "./stats.ts";

const data = {
  times: [0, 3600],
  oracle: [200_000_000_000, 180_000_000_000],
  strategies: [{ name: "Active ETH", result: { value: [100, 90], hold: [100, 95], rebalances: 2, exitGross: 88, exitHold: 95, royalty: 0, strategyFees: 5_000_000 } }],
} as unknown as ReplayData;
const settings = { week: "w", strategies: [{ name: "Active ETH", ...PRESETS.narrow.config }] } as unknown as ReplaySettings;

test("a replay applies only to a strategy with exactly the replayed rules", () => {
  const r = replayFor(PRESETS.narrow.config, data, settings)!;
  assert.equal(r.name, "Active ETH");
  assert.ok(Math.abs(r.resultPct - (88 / 95 - 1) * 100) < 1e-9);
  assert.equal(r.fees, 5);
  assert.equal(r.startPrice, 2000);
  assert.equal(replayFor({ ...PRESETS.narrow.config, royaltyE6: 1 }, data, settings), null);
  assert.equal(replayFor(PRESETS.narrow.config, data, null), null);
});

test("the shown result is the live record once it is a week old, else the replay, else nothing", () => {
  const rp = replayFor(PRESETS.narrow.config, data, settings);
  const v = (weeks: number, pct: number | null) => ({ weeks, resultPct: pct }) as StrategyView;
  assert.deepEqual(shownResult(v(1, 2), rp), { pct: 2, source: "live" });
  assert.equal(shownResult(v(0, 2), rp)?.source, "replay");
  assert.equal(shownResult(v(0, 2), null), null);
  const ex = exampleSeries(rp!);
  assert.equal(ex.strat[0], 1000);
  assert.equal(ex.hold[1], 950);
  const [lo, hi] = sparkDomain([rp]);
  assert.ok(lo < 900 && hi > 1000);
});
