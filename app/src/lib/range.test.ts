import assert from "node:assert/strict";
import test from "node:test";
import { PRESETS } from "./rules-form.ts";
import { BAND_MAX_TICKS, BAND_MIN_TICKS, bandLabel, bandPrices, clampHalfWidth, halfWidthAt, percentFrom, sidePct, stepHalfWidth } from "./range.ts";

test("the band is symmetric in ticks around today's price", () => {
  const { low, high } = bandPrices(2119, 264);
  assert.equal(Math.round(low), 2064);
  assert.equal(Math.round(high), 2176);
  assert.ok(Math.abs(low * high - 2119 * 2119) < 1e-6);
});

test("a handle dropped on a price gives the half-width in whole tick spacings, from either side", () => {
  const today = 2000;
  const h = halfWidthAt(today, bandPrices(today, 300).high);
  assert.equal(h, 300);
  assert.equal(halfWidthAt(today, bandPrices(today, 300).low), 300);
  assert.equal(halfWidthAt(today, today), 2);
  assert.equal(halfWidthAt(today, 2000.4) % 2, 0);
  assert.equal(halfWidthAt(0, 5), 2);
});

test("steps move one tick spacing and never go below one", () => {
  assert.equal(stepHalfWidth(264, 1), 266);
  assert.equal(stepHalfWidth(264, -1, 10), 244);
  assert.equal(stepHalfWidth(2, -1), 2);
});

test("percent from today is signed", () => {
  assert.equal(Math.round(percentFrom(2000, 2100) * 1e6) / 1e6, 5);
  assert.equal(Math.round(percentFrom(2000, 1900) * 10) / 10, -5);
});

test("the limits come from a quarter day and thirty days of ETH movement, and the demo bands sit inside them", () => {
  assert.ok(BAND_MIN_TICKS < PRESETS.active.config.halfWidth && PRESETS.calm.config.halfWidth < BAND_MAX_TICKS);
  assert.equal(BAND_MIN_TICKS % 2, 0);
  assert.equal(clampHalfWidth(2), BAND_MIN_TICKS);
  assert.equal(clampHalfWidth(10 ** 6), BAND_MAX_TICKS);
  assert.equal(clampHalfWidth(300), 300);
});

test("the two sides are named honestly: real numbers when they differ, a plus-minus only when they match", () => {
  const { down, up } = sidePct(264);
  assert.ok(down < up);
  assert.equal(bandLabel(264), "−2.6% / +2.7%");
  assert.equal(bandLabel(20), "±0.2%");
});

test("before fees a band trails holding after a move, and a narrow band trails more for the same move", async () => {
  const { vsHoldingAfterMove } = await import("./range.ts");
  const a = PRESETS.active.config.halfWidth;
  const c = PRESETS.calm.config.halfWidth;
  assert.equal(Math.round(vsHoldingAfterMove(a, 0) * 1e9), 0);
  for (const m of [-6, -2.4, 2.4, 6]) {
    assert.ok(vsHoldingAfterMove(a, m) < 0);
    assert.ok(vsHoldingAfterMove(a, m) < vsHoldingAfterMove(c, m), `move ${m}`);
  }
  // At its own upper edge (+2.37% for 234 ticks) the Active band trails by about 0.59%.
  const edge = (Math.pow(1.0001, a) - 1) * 100;
  assert.ok(Math.abs(vsHoldingAfterMove(a, edge) + 0.588) < 0.01);
  // and the same at its lower edge, where the band is all ETH
  const low = (Math.pow(1.0001, -a) - 1) * 100;
  assert.ok(Math.abs(vsHoldingAfterMove(a, low) + 0.588) < 0.01);
  // past either edge the band stops following the price, so it falls further behind
  assert.ok(vsHoldingAfterMove(a, low - 5) < vsHoldingAfterMove(a, low));
  assert.ok(vsHoldingAfterMove(a, edge + 5) < vsHoldingAfterMove(a, edge));
});
