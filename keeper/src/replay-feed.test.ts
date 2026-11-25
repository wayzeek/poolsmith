import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type Cursor,
  type MainnetSwap,
  advance,
  blockClock,
  dueAt,
  groupByBlock,
  loadSwaps,
  medianSpacing,
  reanchor,
  scale,
} from "./replay-feed.ts";

const E18 = 10n ** 18n;
/** A flat 1,000 sqrt price by default, so the price never moves and every side's move is 0. */
const swap = (block: number, logIndex: number, usdc: bigint, weth: bigint, liquidity = 7n, sqrtPriceX96 = 1000n): MainnetSwap => ({
  block,
  logIndex,
  usdc,
  weth,
  liquidity,
  sqrtPriceX96,
});
/** Twelve seconds a block from block 100 at time 1,000. */
const clock = blockClock([
  { block: 100, timestamp: 1_000 },
  { block: 1_100, timestamp: 13_000 },
]);

test("two WETH-in swaps in one block sum into one sellEth trade with the last row's liquidity", () => {
  const trades = groupByBlock([swap(100, 1, -4000n, 1n * E18, 5n), swap(100, 2, -8000n, 2n * E18, 6n)], clock);
  assert.equal(trades.length, 1);
  assert.deepEqual(trades[0].sellEth, { amountIn: 3n * E18, liquidity: 6n, moveE9: 0n });
  assert.equal(trades[0].buyEth, null);
  assert.equal(trades[0].block, 100);
  assert.equal(trades[0].time, 1_000);
});

test("a block with swaps both ways gives one trade per side", () => {
  const trades = groupByBlock([swap(101, 1, 4000n, -E18, 5n), swap(101, 2, -4000n, E18, 9n), swap(102, 0, 10n, -1n)], clock);
  assert.equal(trades.length, 2);
  assert.deepEqual(trades[0].buyEth, { amountIn: 4000n, liquidity: 5n, moveE9: 0n });
  assert.deepEqual(trades[0].sellEth, { amountIn: E18, liquidity: 9n, moveE9: 0n });
  assert.equal(trades[0].time, 1_012);
  assert.deepEqual(trades[1].buyEth, { amountIn: 10n, liquidity: 7n, moveE9: 0n });
  assert.equal(trades[1].sellEth, null);
});

// Mainnet's sqrt price is WETH per USDC, so WETH in raises it and lowers ours. Each swap's move is
// |s^2 - prev^2| / s^2 in billionths, rounded down: 1,000 -> 1,010 is 20,100e9 / 1,020,100 = 19,703,950;
// 1,010 -> 1,020 is 20,300e9 / 1,040,400 = 19,511,726; 1,010 -> 1,000 is 20,100e9 / 1,000,000 = 20,100,000.

test("a one-swap side moves by that swap's own move from the previous row's price", () => {
  const trades = groupByBlock([swap(99, 0, 1n, -1n, 7n, 1000n), swap(100, 0, -4000n, E18, 7n, 1010n)], clock);
  assert.equal(trades[1].sellEth?.moveE9, 19_703_950n);
});

test("two same-direction swaps in one block add their moves", () => {
  const trades = groupByBlock(
    [swap(99, 0, 1n, -1n, 7n, 1000n), swap(100, 0, -4000n, E18, 7n, 1010n), swap(100, 1, -4000n, E18, 7n, 1020n)],
    clock,
  );
  assert.equal(trades[1].sellEth?.moveE9, 19_703_950n + 19_511_726n);
  assert.equal(trades[1].buyEth, null);
});

test("interleaved buys and sells in one block keep their gross moves apart", () => {
  const trades = groupByBlock(
    [
      swap(99, 0, 1n, -1n, 7n, 1000n),
      swap(100, 0, -4000n, E18, 7n, 1010n),
      swap(100, 1, 4000n, -E18, 7n, 1000n),
      swap(100, 2, -4000n, E18, 7n, 1010n),
    ],
    clock,
  );
  assert.equal(trades[1].sellEth?.moveE9, 2n * 19_703_950n);
  assert.equal(trades[1].buyEth?.moveE9, 20_100_000n);
});

test("a move under a millionth still counts, so tiny swaps are sent", () => {
  // 1e9 -> 1e9 + 100 in sqrt moves the price by about 2e-7: 199 billionths, which would be 0 in millionths.
  const trades = groupByBlock([swap(99, 0, 1n, -1n, 7n, 10n ** 9n), swap(100, 0, -1n, 1n, 7n, 10n ** 9n + 100n)], clock);
  assert.equal(trades[1].sellEth?.moveE9, 199n);
});

test("the first swap in the files has no previous row, so it moves 0", () => {
  const trades = groupByBlock([swap(100, 0, -4000n, E18, 7n, 1010n), swap(100, 1, -4000n, E18, 7n, 1020n)], clock);
  assert.equal(trades[0].sellEth?.moveE9, 19_511_726n);
});

test("loadSwaps reads mainnet's post-swap sqrt price", () => {
  const dir = mkdtempSync(join(tmpdir(), "replay-feed-"));
  const file = join(dir, "swaps.csv");
  writeFileSync(file, "block,logIndex,amountUsdc,amountWeth,liquidity,sqrtPriceX96\n100,3,-4000,1000,7,1234567\n");
  assert.deepEqual(loadSwaps([file]), [{ block: 100, logIndex: 3, usdc: -4000n, weth: 1000n, liquidity: 7n, sqrtPriceX96: 1234567n }]);
  rmSync(dir, { recursive: true });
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
