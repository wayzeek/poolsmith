import assert from "node:assert/strict";
import test from "node:test";
import { cooldownText } from "./format.ts";
import { tokenSet } from "./token.ts";
import { formFromConfig, parseForm, PRESETS } from "./rules-form.ts";
import { hallmarkOf } from "./hallmark.ts";

test("token icons use the small set at exactly 20px up to 24px and the large set at 32 or 48 above", () => {
  assert.deepEqual(tokenSet(16), { grid: 10, px: 20 });
  assert.deepEqual(tokenSet(24), { grid: 10, px: 20 });
  assert.deepEqual(tokenSet(25), { grid: 16, px: 32 });
  assert.deepEqual(tokenSet(40), { grid: 16, px: 48 });
  assert.deepEqual(tokenSet(200), { grid: 16, px: 48 });
});

test("a wait shows in whole minutes while the exact seconds, and so the hallmark, are kept", () => {
  assert.equal(cooldownText(2747), "46 min");
  assert.equal(cooldownText(60), "1 min");
  assert.equal(cooldownText(30), "30 s");
  const f = formFromConfig(PRESETS.active.config);
  assert.equal(f.values.wait, "46");
  assert.equal(hallmarkOf(parseForm(f).rules!), hallmarkOf(PRESETS.active.config));
});
