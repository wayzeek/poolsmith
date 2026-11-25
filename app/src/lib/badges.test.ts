import assert from "node:assert/strict";
import test from "node:test";
import { badgeSources, smithBadges, strategyBadges } from "./badges.ts";
import { WEEK } from "./stats.ts";

const now = 1_800_000_000;

// `live` is how long since launch, in seconds; by default a view is fresh with no band move.
const v = (over: { id?: number; isCopy?: boolean; live?: number; bandMoves?: number; outsideWeeks?: number; resultPct?: number | null; recordPct?: number | null; royaltiesFromOthers?: number } = {}) => ({
  id: over.id ?? 1,
  strategy: { isCopy: over.isCopy ?? false },
  launchedAt: now - (over.live ?? 0),
  bandMoves: over.bandMoves ?? 0,
  resultPct: over.resultPct === undefined ? null : over.resultPct,
  // Ranked reads the live record; it follows resultPct unless a test sets it apart.
  recordPct: over.recordPct !== undefined ? over.recordPct : over.resultPct === undefined ? null : over.resultPct,
  outsideWeeks: over.outsideWeeks ?? Math.floor((over.live ?? 0) / WEEK),
  royaltiesFromOthers: over.royaltiesFromOthers ?? 0,
}) as never;

test("a fresh original earns only Original, and a copy earns nothing", () => {
  assert.deepEqual(strategyBadges(v(), now), ["original"]);
  assert.deepEqual(strategyBadges(v({ isCopy: true }), now), []);
});

test("Beat holding needs a full week since the first outside deposit and a positive result; Ranked needs a week and a band move", () => {
  assert.deepEqual(strategyBadges(v({ live: 0, resultPct: 5 }), now), ["original"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, resultPct: 5 }), now), ["original", "beat-holding"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, resultPct: -1 }), now), ["original"]);
  // four weeks live, but nobody but the creator has deposited: no Beat holding
  assert.deepEqual(strategyBadges(v({ live: 4 * WEEK, bandMoves: 2, outsideWeeks: 0, resultPct: 5 }), now), ["original", "ranked"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, bandMoves: 1, resultPct: 0 }), now), ["original", "ranked"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, bandMoves: 0, resultPct: 0 }), now), ["original"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, bandMoves: 1, resultPct: null }), now), ["original"]);
  // Ranked follows the live record and Beat holding still follows the holders' result.
  assert.deepEqual(strategyBadges(v({ live: WEEK, bandMoves: 1, resultPct: 5, recordPct: null }), now), ["original", "beat-holding"]);
  assert.deepEqual(strategyBadges(v({ live: WEEK, bandMoves: 1, resultPct: null, recordPct: -2 }), now), ["original", "ranked"]);
});

test("a smith has First strike once they forged, Royalty earned once a cut was paid, plus what their strategies earned", () => {
  assert.deepEqual(smithBadges([], now), []);
  assert.deepEqual(smithBadges([v({ isCopy: true })], now), ["first-strike"]);
  assert.deepEqual(smithBadges([v(), v({ isCopy: true, royaltiesFromOthers: 3, live: 4 * WEEK, bandMoves: 1, resultPct: 2 })], now), ["original", "first-strike", "beat-holding", "royalty", "ranked"]);
});

test("each badge points at the strategies that earned it, so Original names the first registration", () => {
  const src = badgeSources([v({ id: 7, isCopy: true }), v({ id: 3 }), v({ id: 9, royaltiesFromOthers: 2, live: WEEK, bandMoves: 1, resultPct: -1 })] as never[], now);
  assert.deepEqual((src.get("original") ?? []).map((s) => (s as { id: number }).id), [3, 9]);
  assert.deepEqual((src.get("first-strike") ?? []).map((s) => (s as { id: number }).id), [3]);
  assert.deepEqual((src.get("royalty") ?? []).map((s) => (s as { id: number }).id), [9]);
  assert.deepEqual((src.get("ranked") ?? []).map((s) => (s as { id: number }).id), [9]);
  assert.equal(src.get("beat-holding"), undefined);
});
