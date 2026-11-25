// The replay feed: real mainnet ETH/USDC swaps (Uniswap v3's USDC/WETH 0.05% pool) turned into a schedule of trades
// for the testnet pool, replayed at real speed. Only loadSwaps and loadBlocks touch the disk; the rest is pure.
import { readFileSync } from "node:fs";

/**
 * One mainnet swap. Amounts are raw units signed from the pool's side: positive flowed into the pool. `sqrtPriceX96`
 * is the mainnet pool's price after the swap, in its own order (token0 USDC, token1 WETH), so it runs the other way
 * from ours, where ETH is currency0.
 */
export type MainnetSwap = { block: number; logIndex: number; usdc: bigint; weth: bigint; liquidity: bigint; sqrtPriceX96: bigint };

/**
 * What flowed in on one side within a block, with the mainnet pool's liquidity after the side's last swap, and
 * `moveE9`, the gross relative move those swaps made in our price, in billionths (fine enough that a tiny swap's
 * move does not round to 0): each swap's own move from the
 * previous row's post-swap price, summed over the side's swaps.
 */
export type Side = { amountIn: bigint; liquidity: bigint; moveE9: bigint };

/** One block of mainnet flow. sellEth is WETH in (raw wei), buyEth is USDC in (raw 6-decimal units). */
export type Trade = { time: number; block: number; sellEth: Side | null; buyEth: Side | null };

/** Where the replay is: the next trade to send, and the wall-clock second that data second `anchorData` maps to. */
export type Cursor = { index: number; anchorWall: number; anchorData: number };

function lines(file: string): string[] {
  const all = readFileSync(file, "utf8").split("\n");
  return all.slice(1).filter((line) => line.length > 0);
}

/** Reads the swap files in the order given (header block,logIndex,amountUsdc,amountWeth,liquidity,sqrtPriceX96). */
export function loadSwaps(files: string[]): MainnetSwap[] {
  const swaps: MainnetSwap[] = [];
  for (const file of files) {
    for (const line of lines(file)) {
      const [block, logIndex, usdc, weth, liquidity, sqrtPriceX96] = line.split(",");
      swaps.push({
        block: Number(block),
        logIndex: Number(logIndex),
        usdc: BigInt(usdc),
        weth: BigInt(weth),
        liquidity: BigInt(liquidity),
        sqrtPriceX96: BigInt(sqrtPriceX96),
      });
    }
  }
  return swaps;
}

/** Reads the block,timestamp points that sit next to each swap file as `<file>.blocks.csv`. */
export function loadBlocks(files: string[]): { block: number; timestamp: number }[] {
  return files.flatMap((file) =>
    lines(`${file}.blocks.csv`).map((line) => {
      const [block, timestamp] = line.split(",");
      return { block: Number(block), timestamp: Number(timestamp) };
    }),
  );
}

/**
 * Maps a block number to its time by straight lines between the sampled points (one every 1,000 blocks), carrying
 * the nearest two points' slope past either end. Needs at least two points with distinct blocks.
 */
export function blockClock(rows: { block: number; timestamp: number }[]): (block: number) => number {
  const points = [...rows].sort((a, b) => a.block - b.block);
  if (points.length < 2) throw new Error("blockClock needs at least two points");
  return (block) => {
    // The segment [lo, lo + 1] holding the block, clamped to the first or last segment to extrapolate.
    let lo = 0;
    let hi = points.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid].block <= block) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[lo + 1];
    return a.timestamp + ((block - a.block) * (b.timestamp - a.timestamp)) / (b.block - a.block);
  };
}

/**
 * How far one swap moved our price, in billionths of it, from the previous row's mainnet sqrt price to its own. Ours
 * is the inverse of mainnet's, so it moved by (prev^2 - now^2) / now^2: down when WETH came in (mainnet's sqrt price
 * rose), up when USDC came in. Rounded down, and 0 when the swap moved the price against its own direction.
 */
function swapMoveE9(prev: bigint, now: bigint, sellEth: boolean): bigint {
  const diff = sellEth ? now * now - prev * prev : prev * prev - now * now;
  return diff > 0n ? (diff * 1_000_000_000n) / (now * now) : 0n;
}

/**
 * Folds the swaps (in block order) into one trade per block. A block is a single moment to the hook, so every
 * swap in it that sent WETH in adds to sellEth and every one that sent USDC in adds to buyEth. The sides stay gross,
 * not netted, as the testnet pool sees both directions' flow and fees, and so do their moves. The first swap has no
 * previous row and moves 0.
 */
export function groupByBlock(swaps: MainnetSwap[], clock: (block: number) => number): Trade[] {
  const trades: Trade[] = [];
  let current: Trade | null = null;
  let prev: bigint | null = null;
  for (const s of swaps) {
    if (current === null || current.block !== s.block) {
      current = { time: clock(s.block), block: s.block, sellEth: null, buyEth: null };
      trades.push(current);
    }
    const sellEth = s.weth > 0n;
    if (sellEth || s.usdc > 0n) {
      const move = prev === null ? 0n : swapMoveE9(prev, s.sqrtPriceX96, sellEth);
      const side = sellEth ? current.sellEth : current.buyEth;
      const next = { amountIn: (side?.amountIn ?? 0n) + (sellEth ? s.weth : s.usdc), liquidity: s.liquidity, moveE9: (side?.moveE9 ?? 0n) + move };
      if (sellEth) current.sellEth = next;
      else current.buyEth = next;
    }
    prev = s.sqrtPriceX96;
  }
  return trades;
}

/**
 * A mainnet amount scaled by our active liquidity over the mainnet pool's, so it moves our price as much as it moved
 * mainnet's (as sim/ReplayWeek.t.sol does). 0, including when no mainnet liquidity was recorded, means skip.
 */
export function scale(amountIn: bigint, ours: bigint, mainnet: bigint): bigint {
  return mainnet === 0n ? 0n : (amountIn * ours) / mainnet;
}

/** The median of the gaps between consecutive trades' times, in seconds; 0 with fewer than two trades. */
export function medianSpacing(trades: Trade[]): number {
  const gaps = trades.slice(1).map((t, i) => t.time - trades[i].time).sort((a, b) => a - b);
  if (gaps.length === 0) return 0;
  const mid = gaps.length >> 1;
  return gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

/** The wall-clock second a trade is due under the cursor's anchor. */
export function dueAt(trade: Trade, c: Cursor): number {
  return c.anchorWall + (trade.time - c.anchorData);
}

/** Re-pins the anchor so the cursor's trade is due now, e.g. after downtime, keeping the data's own spacing after it. */
export function reanchor(c: Cursor, trades: Trade[], wallNow: number): Cursor {
  return { index: c.index, anchorWall: wallNow, anchorData: trades[c.index].time };
}

/**
 * Moves to the next trade. Past the last one the replay loops: back to the first trade, due one gap (the median
 * spacing, computed once by the caller) after the last, so the loop seam looks like ordinary flow.
 */
export function advance(c: Cursor, trades: Trade[], gap: number = medianSpacing(trades)): Cursor {
  if (c.index + 1 < trades.length) return { ...c, index: c.index + 1 };
  return { index: 0, anchorWall: dueAt(trades[trades.length - 1], c) + gap, anchorData: trades[0].time };
}
