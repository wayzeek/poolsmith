import assert from "node:assert/strict";
import test from "node:test";
import { maxDepositWei, putInValue, quoteDeposit, withdrawPreview } from "./position.ts";
import type { StrategyData } from "./types.ts";

const s = { totalShares: 1_000_000n } as unknown as StrategyData;

test("put-in is the deposit's value at its own price, scaled to what remains", () => {
  // 1 ETH + 2000 USDC at price 2000 (raw 2000), now price 1000: remaining basis fully kept
  assert.equal(putInValue([{ amount0: 1, amount1: 2000, price: 2000 }], 1, 2000, 1000), 4000);
  // half withdrawn: half the basis remains
  assert.equal(putInValue([{ amount0: 1, amount1: 2000, price: 2000 }], 0.5, 1000, 1000), 2000);
  // no record of the deposit: falls back to the remaining basis at today's price
  assert.equal(putInValue([], 1, 2000, 1000), 3000);
});

test("a deposit is matched to the strategy's mix, with shares by the scarcer side and a price-protected maximum", () => {
  const assets = { eth: 10e18, usdc: 20_000e6 };
  const q = quoteDeposit(s, assets, 2000e-12, 1n * 10n ** 18n, 100)!; // 1 ETH, 1% protection
  assert.equal(q.usdcNeeded, 2000e6);
  assert.equal(q.estShares, 100_000n);
  assert.equal(q.minShares, 99_000n);
  assert.ok(q.max1 > 2000_000_000n && q.max1 <= 2020_000_001n);
  assert.equal(quoteDeposit(s, { eth: 0, usdc: 5 }, 1, 1n, 100), null);
  assert.equal(quoteDeposit(s, assets, 1, 0n, 100), null);
});

test("Max respects both balances and leaves ETH for the network fee", () => {
  const assets = { eth: 10e18, usdc: 20_000e6 };
  // plenty of USDC: limited by ETH minus the reserve
  assert.equal(maxDepositWei(1n * 10n ** 18n, 1_000_000_000_000n, assets), 995_000_000_000_000_000n);
  // little USDC: 100 USDC matches 0.05 ETH
  assert.equal(maxDepositWei(5n * 10n ** 18n, 100_000_000n, assets), 50_000_000_000_000_000n);
  assert.equal(maxDepositWei(1000n, 1_000_000_000_000n, assets), 0n);
});

test("the withdrawal preview is what the vault pays, net of the creator's cut, with the sent minimums", () => {
  const est = { gross: 1_200_000_000, held: 1_000_000_000, result: 200_000_000, realisedAfter: 200_000_000, royalty: 40_000_000, payout0: 0.9e18, payout1: 300_000_000 };
  const p = withdrawPreview(est, 890_000_000_000_000_000n, 297_000_000n);
  assert.deepEqual([p.eth, p.usdc, p.worth, p.cut, p.minEth, p.minUsdc], [0.9, 300, 1160, 40, 0.89, 297]);
});
