import assert from "node:assert/strict";
import test from "node:test";
import { badgeSources, smithBadges, strategyBadges } from "./badges.ts";

const v = (over: { id?: number; isCopy?: boolean; weeks?: number; outsideWeeks?: number; resultPct?: number | null; royaltiesFromOthers?: number } = {}) => ({
  id: over.id ?? 1,
  strategy: { isCopy: over.isCopy ?? false },
  weeks: over.weeks ?? 0,
  resultPct: over.resultPct === undefined ? null : over.resultPct,
  outsideWeeks: over.outsideWeeks ?? over.weeks ?? 0,
  royaltiesFromOthers: over.royaltiesFromOthers ?? 0,
}) as never;

test("a fresh original earns only Original, and a copy earns nothing", () => {
  assert.deepEqual(strategyBadges(v()), ["original"]);
  assert.deepEqual(strategyBadges(v({ isCopy: true })), []);
});

test("Beat holding needs a full week since the first outside deposit and a positive result; Three weeks needs the minimum and a result", () => {
  assert.deepEqual(strategyBadges(v({ weeks: 0, resultPct: 5 })), ["original"]);
  assert.deepEqual(strategyBadges(v({ weeks: 1, resultPct: 5 })), ["original", "beat-holding"]);
  assert.deepEqual(strategyBadges(v({ weeks: 1, resultPct: -1 })), ["original"]);
  // four weeks since forging, but nobody but the creator has deposited: no Beat holding
  assert.deepEqual(strategyBadges(v({ weeks: 4, outsideWeeks: 0, resultPct: 5 })), ["original", "three-weeks"]);
  assert.deepEqual(strategyBadges(v({ weeks: 3, resultPct: -1 })), ["original", "three-weeks"]);
  assert.deepEqual(strategyBadges(v({ weeks: 3, resultPct: null })), ["original"]);
});

test("a smith has First strike once they forged, Royalty earned once a cut was paid, plus what their strategies earned", () => {
  assert.deepEqual(smithBadges([]), []);
  assert.deepEqual(smithBadges([v({ isCopy: true })]), ["first-strike"]);
  assert.deepEqual(smithBadges([v(), v({ isCopy: true, royaltiesFromOthers: 3, weeks: 4, resultPct: 2 })]), ["original", "first-strike", "beat-holding", "royalty", "three-weeks"]);
});

test("each badge points at the strategies that earned it, so Original names the first registration", () => {
  const src = badgeSources([v({ id: 7, isCopy: true }), v({ id: 3 }), v({ id: 9, royaltiesFromOthers: 2 })] as never[]);
  assert.deepEqual((src.get("original") ?? []).map((s) => (s as { id: number }).id), [3, 9]);
  assert.deepEqual((src.get("first-strike") ?? []).map((s) => (s as { id: number }).id), [3]);
  assert.deepEqual((src.get("royalty") ?? []).map((s) => (s as { id: number }).id), [9]);
  assert.equal(src.get("beat-holding"), undefined);
});
