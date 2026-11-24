import assert from "node:assert/strict";
import test from "node:test";
import { latestRebalances, paidText, paidUsd, tickToUsd, toMove } from "./moves.ts";
import type { RebalanceLog } from "./chain-data.ts";

const log = (over: Partial<RebalanceLog>): RebalanceLog => ({
  strategyId: 1,
  caller: "0x9d7fa174e30aa48b696fcc368c7b1e6eaac2ffd7",
  baseLower: -199_980,
  baseUpper: -198_000,
  reward0: 0n,
  reward1: 0n,
  block: 100n,
  logIndex: 0,
  tx: "0x01",
  ...over,
});

const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test("a pool tick turns into dollars per ETH", () => {
  // 1.0001^-198,000 * 1e12 is about $2,520.
  near(tickToUsd(-198_000), 2520.0, 0.5);
  near(tickToUsd(0), 1e12, 1e-3);
});

test("moves are this strategy's only, newest first by block then log index, up to the limit", () => {
  const at = (block: bigint, logIndex: number, lower: number, tx: `0x${string}`, strategyId = 1) =>
    log({ block, logIndex, baseLower: lower, baseUpper: lower + 1_000, tx, strategyId });
  const logs = [
    at(5n, 0, -200_000, "0x05"),
    at(9n, 1, -199_000, "0x09b"),
    at(50n, 0, -100, "0x50", 2),
    at(9n, 3, -198_000, "0x09c"),
    at(7n, 0, -200_100, "0x07"),
  ];
  assert.deepEqual(latestRebalances(logs, 1, 3).map((l) => l.tx), ["0x09c", "0x09b", "0x07"]);
  assert.deepEqual(latestRebalances(logs, 3), []);
});

test("the forge placement and rebalances that left the range in place are not moves", () => {
  const logs = [
    log({ block: 1n, tx: "0xf0" }), // forged
    log({ block: 2n, tx: "0xa1" }), // same range: nothing moved
    log({ block: 3n, baseLower: -199_000, baseUpper: -197_000, tx: "0xa2" }),
    log({ block: 4n, baseLower: -199_000, baseUpper: -197_000, tx: "0xa3" }), // same again
  ];
  assert.deepEqual(latestRebalances(logs, 1).map((l) => l.tx), ["0xa2"]);
  assert.deepEqual(latestRebalances([log({ tx: "0xf0" })], 1), []);
});

test("a move prices its range, and its payment adds the ETH and USDC rewards in dollars", () => {
  const m = toMove(log({ reward0: 10n ** 13n, reward1: 50_000n }), 1_700_000_000, true);
  near(m.low, tickToUsd(-199_980), 1e-9);
  near(m.high, tickToUsd(-198_000), 1e-9);
  assert.equal(m.inSwap, true);
  // 0.00001 ETH at $3,000 is $0.03, plus $0.05 of USDC.
  near(paidUsd(m, 3000), 0.08, 1e-12);
});

test("the payment reads as unpaid, under a cent, or dollars and cents", () => {
  assert.equal(paidText(0), "unpaid");
  assert.equal(paidText(0.004), "paid under $0.01");
  assert.equal(paidText(0.08), "paid $0.08");
  assert.equal(paidText(1234.5), "paid $1,234.50");
});
