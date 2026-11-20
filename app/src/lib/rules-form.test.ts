import assert from "node:assert/strict";
import test from "node:test";
import { hallmarkOf } from "./hallmark.ts";
import { editForm, formFromConfig, parseForm, PRESETS } from "./rules-form.ts";

const full = (c: typeof PRESETS.active.config) => c;

test("an untouched preset parses back to exactly the demo strategy's rules, so it gets the same hallmark", () => {
  for (const p of Object.values(PRESETS)) {
    const parsed = parseForm(formFromConfig(p.config));
    assert.deepEqual(parsed.errors, {});
    assert.equal(hallmarkOf(parsed.rules!), hallmarkOf(full(p.config)));
  }
});

test("editing the band drops its exact ticks and the typed percentage is used", () => {
  const f = editForm(formFromConfig(PRESETS.active.config), "w", "3");
  assert.equal(f.exact.w, undefined);
  // the trigger was the band edge, so it follows the band
  assert.equal(f.exact.t, undefined);
  const r = parseForm(f).rules!;
  assert.notEqual(r.halfWidth, 264);
  assert.equal(r.halfWidth % 2, 0);
  assert.equal(r.trigger, r.halfWidth);
});

test("each box reports its own problem and no rules are produced", () => {
  const f = editForm(editForm(formFromConfig(PRESETS.calm.config), "w", "0"), "max", "1.5");
  const p = parseForm(f);
  assert.ok(p.errors.w);
  assert.ok(p.errors.max);
  assert.equal(p.rules, null);
  assert.equal(parseForm(editForm(formFromConfig(PRESETS.calm.config), "fee", "")).errors.fee !== undefined, true);
});

test("a comma works as a decimal point and the keeper share keeps its fine steps", () => {
  const r = parseForm(editForm(formFromConfig(PRESETS.active.config), "keeper", "0,0006")).rules!;
  assert.equal(r.keeperShareE6, 6);
});
