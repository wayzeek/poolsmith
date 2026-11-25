import assert from "node:assert/strict";
import test from "node:test";
import { AUTOPILOT, alignPlan, autopilotGasFor, backoffMs, insideBand, outsidePlan, sqrtFromPriceX96, spendable } from "./align-math.ts";

const Q96 = 2n ** 96n;
/** About $4000 per ETH: 4e-9 USDC raw per wei. */
const oracle = (Q96 * 4n) / 1_000_000_000n;
const fees = { sell: 1950n, buy: 1950n };
const at = (ppm: bigint) => sqrtFromPriceX96((oracle * ppm) / 1_000_000n);

test("the oracle's own sqrt price is inside the band and needs no swap", () => {
  assert.equal(insideBand(sqrtFromPriceX96(oracle), oracle, fees), true);
  assert.equal(alignPlan(sqrtFromPriceX96(oracle), oracle, fees), null);
});

test("the band edges follow each side's fee", () => {
  assert.equal(insideBand(at(1_001_900n), oracle, fees), true);
  assert.equal(insideBand(at(1_002_100n), oracle, fees), false);
  assert.equal(insideBand(at(998_200n), oracle, fees), true);
  assert.equal(insideBand(at(998_000n), oracle, fees), false);
  assert.equal(insideBand(at(991_000n), oracle, { sell: 0n, buy: 10_000n }), true);
});

test("a pool above the oracle sells ETH, one below sells USDC, both limited at the oracle price", () => {
  const above = alignPlan(at(1_006_000n), oracle, fees);
  assert.equal(above?.zeroForOne, true);
  assert.equal(above?.limitSqrtX96, sqrtFromPriceX96(oracle));
  const below = alignPlan(at(994_000n), oracle, fees);
  assert.equal(below?.zeroForOne, false);
  assert.equal(below?.limitSqrtX96, sqrtFromPriceX96(oracle));
});

test("without an oracle price there is nothing to align to", () => {
  assert.equal(alignPlan(at(1_006_000n), 0n, fees), null);
});

test("a fee of a hundred percent counts as outside, as the vault reverts on it", () => {
  assert.equal(insideBand(sqrtFromPriceX96(oracle), oracle, { sell: 1_000_000n, buy: 0n }), false);
});

test("the sqrt price stays inside v4's legal range", () => {
  assert.equal(sqrtFromPriceX96(0n) > 4295128739n, true);
  assert.equal(sqrtFromPriceX96(2n ** 250n) < 1461446703485210103287273052203988822378723970342n, true);
});

test("spendable is the least of the cap and the balance after the reserve", () => {
  assert.equal(spendable(10n, 100n, 0n), 10n);
  assert.equal(spendable(10n, 5n, 0n), 5n);
  assert.equal(spendable(10n, 100n, 95n), 5n);
  assert.equal(spendable(10n, 50n, 80n), 0n);
});

test("backoff doubles per failure up to the ceiling", () => {
  assert.equal(backoffMs(0, 1000, 8000), 0);
  assert.equal(backoffMs(1, 1000, 8000), 1000);
  assert.equal(backoffMs(3, 1000, 8000), 4000);
  assert.equal(backoffMs(10, 1000, 8000), 8000);
});

test("the autopilot gas budget matches AutopilotLib.sol", async () => {
  const { readFileSync } = await import("node:fs");
  const sol = readFileSync(new URL("../../src/libraries/AutopilotLib.sol", import.meta.url), "utf8");
  const constant = (name: string) => {
    const m = new RegExp(`constant ${name} = ([0-9_]+);`).exec(sol);
    assert.ok(m, `${name} not found in AutopilotLib.sol`);
    return BigInt(m[1].replaceAll("_", ""));
  };
  assert.equal(constant("MAX_CANDIDATES"), BigInt(AUTOPILOT.maxCandidates));
  assert.equal(constant("REBALANCE_GAS_CAP"), AUTOPILOT.rebalanceGasCap);
  assert.equal(constant("SETTLE_RESERVE"), AUTOPILOT.settleReserve);
  assert.equal(constant("PRELOOP_GAS"), AUTOPILOT.preloopGas);
  assert.equal(constant("POST_RESERVE"), AUTOPILOT.postReserve);
  assert.equal(constant("SWAP_BODY_ALLOWANCE"), AUTOPILOT.swapBodyAllowance);
  assert.equal(autopilotGasFor(1), 1_610_000n);
  assert.equal(autopilotGasFor(2), 2_460_000n);
});

test("the outside pool is left alone within its own fee of the oracle, on either side", () => {
  assert.equal(outsidePlan(at(1_000_400n), oracle, 450n), null);
  assert.equal(outsidePlan(at(999_600n), oracle, 450n), null);
});

test("the outside pool is aligned once it is further than its fee above or below the oracle", () => {
  const above = outsidePlan(at(1_000_500n), oracle, 450n);
  assert.equal(above?.zeroForOne, true);
  assert.equal(above?.limitSqrtX96, sqrtFromPriceX96(oracle));
  assert.equal(outsidePlan(at(999_500n), oracle, 450n)?.zeroForOne, false);
});

test("the outside pool 33% above the oracle sells ETH down to the oracle's sqrt price", () => {
  const plan = outsidePlan(at(1_330_000n), oracle, 450n);
  assert.equal(plan?.zeroForOne, true);
  assert.equal(plan?.limitSqrtX96, sqrtFromPriceX96(oracle));
});

test("outsidePlan is alignPlan with the pool's fee on both sides", () => {
  for (const ppm of [990_000n, 999_500n, 1_000_300n, 1_001_000n]) {
    assert.deepEqual(outsidePlan(at(ppm), oracle, 450n), alignPlan(at(ppm), oracle, { sell: 450n, buy: 450n }));
  }
});
