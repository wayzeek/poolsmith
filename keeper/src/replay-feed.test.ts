import assert from "node:assert/strict";
import test from "node:test";
import {
  type Cursor,
  type MainnetSwap,
  advance,
  blockClock,
  dueAt,
  groupByBlock,
  medianSpacing,
  reanchor,
  scale,
} from "./replay-feed.ts";

const E18 = 10n ** 18n;
const swap = (block: number, logIndex: number, usdc: bigint, weth: bigint, liquidity = 7n): MainnetSwap => ({
  block,
  logIndex,
  usdc,
  weth,
  liquidity,
});
/** Twelve seconds a block from block 100 at time 1,000. */
const clock = blockClock([
  { block: 100, timestamp: 1_000 },
  { block: 1_100, timestamp: 13_000 },
]);

test("two WETH-in swaps in one block sum into one sellEth trade with the last row's liquidity", () => {
  const trades = groupByBlock([swap(100, 1, -4000n, 1n * E18, 5n), swap(100, 2, -8000n, 2n * E18, 6n)], clock);
  assert.equal(trades.length, 1);
  assert.deepEqual(trades[0].sellEth, { amountIn: 3n * E18, liquidity: 6n });
  assert.equal(trades[0].buyEth, null);
  assert.equal(trades[0].block, 100);
  assert.equal(trades[0].time, 1_000);
});

test("a block with swaps both ways gives one trade per side", () => {
  const trades = groupByBlock([swap(101, 1, 4000n, -E18, 5n), swap(101, 2, -4000n, E18, 9n), swap(102, 0, 10n, -1n)], clock);
  assert.equal(trades.length, 2);
  assert.deepEqual(trades[0].buyEth, { amountIn: 4000n, liquidity: 5n });
  assert.deepEqual(trades[0].sellEth, { amountIn: E18, liquidity: 9n });
  assert.equal(trades[0].time, 1_012);
  assert.deepEqual(trades[1].buyEth, { amountIn: 10n, liquidity: 7n });
  assert.equal(trades[1].sellEth, null);
});

test("the block clock interpolates between points and extrapolates past both ends", () => {
  assert.equal(clock(600), 7_000);
  assert.equal(clock(1_100), 13_000);
  assert.equal(clock(1_200), 14_200);
  assert.equal(clock(50), 400);
  const three = blockClock([
    { block: 0, timestamp: 0 },
    { block: 10, timestamp: 100 },
    { block: 20, timestamp: 120 },
  ]);
  assert.equal(three(15), 110);
  assert.equal(three(30), 140);
});

test("scale takes our share of the mainnet amount and rounds small swaps down to zero", () => {
  assert.equal(scale(1000n, 1n, 10n), 100n);
  assert.equal(scale(5n, 1n, 10n), 0n);
  assert.equal(scale(5n, 1n, 0n), 0n);
});

const trades = groupByBlock([swap(100, 0, 1n, -1n), swap(105, 0, 1n, -1n), swap(110, 0, 1n, -1n), swap(130, 0, 1n, -1n)], clock);
// Times 1,000, 1,060, 1,120 and 1,360: spacings 60, 60 and 240 seconds.

test("the median spacing is taken over consecutive trades", () => {
  assert.equal(medianSpacing(trades), 60);
  assert.equal(medianSpacing(trades.slice(0, 1)), 0);
});

test("reanchoring after five hours down makes the current trade due now and keeps the spacing", () => {
  const start: Cursor = { index: 0, anchorWall: 50_000, anchorData: trades[0].time };
  const at = advance(start, trades, 60);
  const now = 50_000 + 60 + 5 * 3_600;
  const back = reanchor(at, trades, now);
  assert.equal(back.index, 1);
  assert.equal(dueAt(trades[1], back), now);
  assert.equal(dueAt(trades[2], back) - dueAt(trades[1], back), 60);
});

test("advancing past the last trade wraps to the first, due one median spacing after the last", () => {
  let c: Cursor = { index: 0, anchorWall: 50_000, anchorData: trades[0].time };
  const spacing = medianSpacing(trades);
  for (let i = 0; i < 3; i++) c = advance(c, trades, spacing);
  assert.equal(c.index, 3);
  const lastDue = dueAt(trades[3], c);
  const wrapped = advance(c, trades, spacing);
  assert.equal(wrapped.index, 0);
  assert.equal(dueAt(trades[0], wrapped), lastDue + 60);
  assert.ok(dueAt(trades[0], wrapped) > lastDue);
});
