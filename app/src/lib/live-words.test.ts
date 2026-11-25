import { test } from "node:test";
import assert from "node:assert/strict";
import { comparedText, daysText, ledgerSentence, liveForText, rankedText, shownLedger, signedUsd, weekRanges } from "./live-words.ts";
import type { Ledger } from "./record.ts";

test("liveForText counts whole days, so the figure can be checked against the launch date", () => {
  assert.equal(liveForText(3600), "Live for less than a day");
  assert.equal(liveForText(86400), "Live for 1 day");
  assert.equal(liveForText(9.5 * 86400), "Live for 9 days");
  // A table's "Live for" column carries the same count without repeating its header.
  assert.equal(daysText(3600), "less than a day");
  assert.equal(daysText(86400), "1 day");
  assert.equal(daysText(9.5 * 86400), "9 days");
});

test("rankedText and comparedText name the date or the first band move", () => {
  const d = Date.UTC(2026, 11, 2) / 1000;
  assert.equal(rankedText({ date: d }), "Ranked from 2 Dec");
  assert.equal(comparedText({ date: d }), "Compared with holding from 2 Dec");
  assert.equal(rankedText({ afterMove: true }), "Ranked after its first band move");
  assert.equal(comparedText({ afterMove: true }), "Compared with holding after its first band move");
  assert.equal(rankedText(null), null);
  assert.equal(comparedText(null), null);
});

const ledger = (o: Partial<Ledger>): Ledger => ({ worth: 0, hold: 0, diff: 0, diffPct: 0, fees: 0, band: 0, cut: 0, ...o });

test("shownLedger rounds once, so the Difference is the shown worth less the shown holding", () => {
  // Rounded on its own, the gap of -12.8 would show as -$13 beside $968 and $980.
  const s = shownLedger(ledger({ worth: 967.6, hold: 980.4, diff: -12.8, fees: 0.2, band: -13, cut: 0 }));
  assert.deepEqual(s, { worth: 968, hold: 980, diff: -12, fees: 0, cut: 0, band: -12 });
  assert.equal(s.fees + s.band - s.cut, s.diff);
});

test("ledgerSentence splits the difference into fees and the band", () => {
  assert.equal(
    ledgerSentence(shownLedger(ledger({ worth: 981.6, hold: 1000, fees: 12.4, cut: 0 }))),
    "The band earned $12 in fees and lost $30 against holding by trading as ETH moved.",
  );
  // A gain: the cut is named so fees + band - cut reconciles with the Difference of +$25.
  const g = shownLedger(ledger({ worth: 1025.2, hold: 1000, fees: 8, cut: 2.8 }));
  assert.equal(g.diff, 25);
  assert.equal(ledgerSentence(g), "The band earned $8 in fees and gained $20 on holding by trading as ETH moved. The creator's cut is $3.");
});

test("signedUsd keeps the sign, with a real minus and no sign on zero", () => {
  assert.equal(signedUsd(-18.5), "−$19");
  assert.equal(signedUsd(1234.4), "+$1,234");
  assert.equal(signedUsd(-0.3), "$0");
});

test("weekRanges dates each week from its start to the next, the last to the run's end", () => {
  const d = (day: number, month = 9) => Date.UTC(2026, month, day) / 1000;
  assert.deepEqual(weekRanges([d(26), d(2, 10), d(9, 10)], d(16, 10)), [
    { start: d(26), text: "26 Oct to 2 Nov" },
    { start: d(2, 10), text: "2 Nov to 9 Nov" },
    { start: d(9, 10), text: "9 Nov to 16 Nov" },
  ]);
});
