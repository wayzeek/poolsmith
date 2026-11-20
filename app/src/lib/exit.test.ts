import assert from "node:assert/strict";
import test from "node:test";
import { estimateExit } from "./exit.ts";
import type { AccountData, StrategyData } from "./types.ts";

const strategy = { totalShares: 1000n, config: { royaltyE6: 200000 } } as unknown as StrategyData;
const acct = (over: Partial<AccountData> = {}): AccountData => ({
  shares: 100n,
  basis0: 1000n,
  basis1: 1000n,
  realised: 0n,
  charged: 0n,
  carry: 0n,
  lastDepositBlock: 0n,
  ...over,
});

test("no royalty when behind holding", () => {
  // price 1: held = 2000, strategy worth 1000 + 1000 per 1000 shares -> 100 shares pay 200
  const e = estimateExit(strategy, acct(), { eth: 10000, usdc: 10000 }, 1, 100n)!;
  assert.equal(e.gross, 2000);
  assert.equal(e.royalty, 0);
});

test("royalty is rate times the gain over holding", () => {
  const e = estimateExit(strategy, acct({ basis0: 500n, basis1: 500n }), { eth: 10000, usdc: 10000 }, 1, 100n)!;
  assert.equal(e.result, 1000);
  assert.equal(e.royalty, 200);
  assert.equal(e.payout0 + e.payout1, 1800);
});

test("high-water mark: gains already charged are not charged twice", () => {
  const e = estimateExit(strategy, acct({ basis0: 500n, basis1: 500n, realised: 400n, charged: 1400n }), { eth: 10000, usdc: 10000 }, 1, 100n)!;
  assert.equal(e.royalty, 0);
});

test("rejects more shares than held", () => {
  assert.equal(estimateExit(strategy, acct(), { eth: 1, usdc: 1 }, 1, 101n), null);
});
