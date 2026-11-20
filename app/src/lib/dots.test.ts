import assert from "node:assert/strict";
import test from "node:test";
import { placeLabels, bandModel, chartModel, lineCells, resample, spreadLabels, straightSeries } from "./dots.ts";

test("resample keeps both ends", () => {
  assert.deepEqual(resample([0, 10], 3), [0, 5, 10]);
  assert.equal(resample([1, 2, 3, 4], 7)[6], 4);
});

test("a position path is two straight lines that start at put-in and ends at the real hold and value", () => {
  const s = straightSeries({ putIn: 1000, hold: 932, have: 879 }, 50);
  assert.equal(s.hold[0], 1000);
  assert.equal(s.strat[0], 1000);
  assert.ok(Math.abs(s.hold[49] - 932) < 1e-9);
  assert.ok(Math.abs(s.strat[49] - 879) < 1e-9);
  assert.ok(Math.abs(s.strat[25] - (1000 + (879 - 1000) * (25 / 49))) < 1e-9);
});

test("a line fills steep stretches so it stays unbroken", () => {
  const cells = lineCells([0, 6]);
  const col0 = cells.filter((c) => c.col === 0).map((c) => c.row);
  const col1 = cells.filter((c) => c.col === 1).map((c) => c.row);
  assert.ok(Math.max(...col0) >= 3 && Math.min(...col1) <= 3);
});

test("higher values sit on higher rows and labels are pushed apart", () => {
  const m = chartModel({ hold: [900, 950], strat: [900, 1000], putIn: 900 }, { width: 300, height: 120, labels: true, ticks: true });
  assert.ok(m.rowOf(1000) < m.rowOf(900));
  assert.equal(m.holdRows.length, m.cols);
  const out = spreadLabels([{ y: 10 }, { y: 12 }, { y: 100 }]);
  assert.deepEqual(out.map((o) => o.y), [10, 46, 100]);
});

test("the band diagram puts the upper edge above the price and adds trigger rows only when they differ", () => {
  const m = bandModel(2.7, 2.7, 1831, 480);
  assert.ok(m.upperRow < m.nowRow && m.nowRow < m.lowerRow);
  assert.deepEqual(m.triggerRows, []);
  assert.equal(bandModel(2.7, 1.5, 1831, 480).triggerRows.length, 2);
});

test("a flat line is not stretched into a slope by rounding noise", () => {
  const m = chartModel({ hold: [2119, 2119], strat: [2119, 2118.9999], putIn: 2119 }, { width: 300, height: 120, labels: true, ticks: true });
  assert.ok(Math.max(...m.stratRows) - Math.min(...m.stratRows) <= 1);
});

test("labels never overlap and stay inside the chart, even when they all want the same row", () => {
  const out = placeLabels([{ y: 100 }, { y: 100 }, { y: 100 }, { y: 100 }], 16, 10, 120);
  assert.ok(out.every((o, i) => i === 0 || o.y - out[i - 1].y >= 16));
  assert.ok(out[0].y >= 10 && out[3].y <= 120);
  const low = placeLabels([{ y: 118 }, { y: 120 }, { y: 125 }], 16, 10, 120);
  assert.ok(low[2].y <= 120 && low[1].y <= low[2].y - 16);
});

test("a two-line block stays whole when the low price sits just under today", () => {
  // yLow is 6px below today: the block (today plus the width line, h 16) must not be split by the low label.
  const out = placeLabels([{ y: 100, h: 16, k: "today" }, { y: 106, k: "low" }, { y: 60, k: "high" }], 17, 8, 258);
  const today = out.find((o) => o.k === "today")!;
  const low = out.find((o) => o.k === "low")!;
  assert.ok(low.y >= today.y + 16 + 17, "low clears the whole block");
  assert.ok(out.find((o) => o.k === "high")!.y <= today.y - 17);
});

test("top-heavy labels are pushed down from min and keep their gaps", () => {
  const out = placeLabels([{ y: 0 }, { y: 2 }, { y: 4 }, { y: 6 }], 17, 8, 258);
  assert.equal(out[0].y, 8);
  assert.ok(out.every((o, i) => i === 0 || o.y - out[i - 1].y >= 17));
});
