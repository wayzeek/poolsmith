import assert from "node:assert/strict";
import test from "node:test";
import { BAND_MAX_PCT, BAND_MIN_PCT, COOLDOWN_SECONDS, MAX_MOVES_PER_DAY, STEPS, bandToStep, floorToStep, frequencyToStep, setBandStep, setFrequencyStep, stepToBand, stepToFloor, stepToFrequency } from "./plain-controls.ts";
import { formFromConfig, parseForm, PRESETS } from "./rules-form.ts";
import { ticksToPct } from "./rules.ts";

test("the band slider runs from wide and calm to narrow and busy, and the demo bands sit inside it", () => {
  assert.ok(BAND_MIN_PCT < 1.5 && BAND_MAX_PCT > 15 && BAND_MAX_PCT < 16);
  assert.equal(stepToBand(0), BAND_MAX_PCT);
  assert.ok(Math.abs(stepToBand(STEPS) - BAND_MIN_PCT) < 1e-9);
  const calm = bandToStep(ticksToPct(PRESETS.calm.config.halfWidth));
  const active = bandToStep(ticksToPct(PRESETS.active.config.halfWidth));
  assert.ok(0 < calm && calm < active && active < STEPS);
  assert.ok(Math.abs(bandToStep(stepToBand(37)) - 37) <= 1);
});

test("frequency runs from once a day to once per price update, with one rule for the wait", () => {
  assert.equal(MAX_MOVES_PER_DAY, 33);
  assert.equal(stepToFrequency(0), 1);
  assert.equal(stepToFrequency(STEPS), MAX_MOVES_PER_DAY);
  assert.equal(frequencyToStep(1), 0);
  assert.equal(COOLDOWN_SECONDS, PRESETS.calm.config.cooldown);
  assert.equal(COOLDOWN_SECONDS, PRESETS.balanced.config.cooldown);
  assert.equal(COOLDOWN_SECONDS, PRESETS.active.config.cooldown);
});

test("the floor slider's low end is the smallest share the vault accepts and its high end half the money", () => {
  assert.equal(stepToFloor(0), 0.0001);
  assert.equal(stepToFloor(STEPS), 50);
  assert.equal(floorToStep(25), 50);
  assert.equal(floorToStep(25) < STEPS, true);
});

test("moving the band slider carries the trigger along, and the frequency slider sets limit and wait together", () => {
  const start = formFromConfig(PRESETS.active.config);
  const wider = setBandStep(start, 10);
  const p = parseForm(wider);
  assert.deepEqual(p.errors, {});
  assert.equal(p.rules!.trigger, p.rules!.halfWidth);
  const often = parseForm(setFrequencyStep(wider, STEPS)).rules!;
  assert.equal(often.maxRebalancesPerDay, MAX_MOVES_PER_DAY);
  assert.equal(often.cooldown, COOLDOWN_SECONDS);
  // moving the slider back to the preset's own limit gives back the preset's own wait, so its hallmark can match
  const back = parseForm(setFrequencyStep(setFrequencyStep(start, STEPS), 0)).rules!;
  assert.equal(back.cooldown, PRESETS.active.config.cooldown);
  assert.equal(back.maxRebalancesPerDay, 1);
});

test("a trigger the creator set stays put when the band moves", () => {
  const f = { ...formFromConfig({ ...PRESETS.active.config, trigger: 100 }) };
  assert.equal(parseForm(setBandStep(f, 0)).rules!.trigger, 100);
});
