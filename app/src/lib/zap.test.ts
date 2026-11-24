import assert from "node:assert/strict";
import test from "node:test";
import { inRangeLiquidity, strategyAssets } from "./liquidity.ts";
import type { StrategyData } from "./types.ts";
import { bandLimit, capacityToLimit, isQuote, isWithdrawQuote, isqrt, quoteZap, quoteZapWithdraw, swapExactIn, type WithdrawZapInput, type WithdrawZapQuote, type ZapPools, type ZapQuote } from "./zap.ts";

const Q96 = 2n ** 96n;
// ETH at $2,000: USDC raw units per wei.
const price = 2000e6 / 1e18;
const priceX96 = BigInt(Math.floor(price * 2 ** 96));
const sqrtP = Math.sqrt(price);
const tick = Math.floor(Math.log(price) / Math.log(1.0001));
const fees = { sell: 400, buy: 420 };

const strategy = {
  id: 1,
  totalShares: 1_000_000n,
  floorLiquidity: 2_000_000_000_000n,
  baseLiquidity: 40_000_000_000_000n,
  limitLiquidity: 0n,
  baseLower: Math.floor((tick - 700) / 2) * 2,
  baseUpper: Math.floor((tick + 700) / 2) * 2,
  limitLower: 0,
  limitUpper: 0,
  idle0: 0n,
  idle1: 0n,
  budget0: 0n,
  budget1: 0n,
} as unknown as StrategyData;

// About 1,000 ETH and $2M on each side of the price in the Poolsmith pool, half of that outside.
const deep = 4.47e16;
const pools: ZapPools = {
  inPool: { sqrt: sqrtP, liquidity: deep },
  fees,
  outside: { sqrt: sqrtP, liquidity: deep / 2, fee: 450 },
};

const quote = (mode: "usdc" | "eth", amountIn: bigint, p: ZapPools = pools, slipBps = 50): ZapQuote => {
  const q = quoteZap({ s: strategy, pools: p, price, priceX96, mode, amountIn, slipBps });
  assert.ok(isQuote(q), `expected a quote, got ${JSON.stringify(q, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  return q;
};

test("isqrt is exact around large squares", () => {
  assert.equal(isqrt(0n), 0n);
  assert.equal(isqrt(1n), 1n);
  assert.equal(isqrt(15n), 3n);
  const r = 123456789012345678901234567890n;
  assert.equal(isqrt(r * r), r);
  assert.equal(isqrt(r * r - 1n), r - 1n);
  assert.equal(isqrt(r * r + 1n), r);
});

test("a swap through constant liquidity follows x*y=k less the fee, and stops at its limit", () => {
  const pool = { sqrt: sqrtP, liquidity: deep };
  // Selling 10 ETH: the reserves are L/sqrt ETH and L*sqrt USDC.
  const sell = swapExactIn(pool, true, 10e18, 500);
  const x = deep / sqrtP;
  const y = deep * sqrtP;
  const net = 10e18 * (1 - 500 / 1e6);
  assert.ok(Math.abs(sell.out - (y * net) / (x + net)) / sell.out < 1e-9);
  assert.equal(sell.used, 10e18);
  // A limit just under the price uses only what reaches it.
  const limit = sqrtP * 0.9999;
  const cut = swapExactIn(pool, true, 10e18, 500, limit);
  assert.ok(cut.used < 10e18 && cut.sqrtAfter === limit);
  assert.ok(Math.abs(cut.used - capacityToLimit(pool, true, 500, limit)) / cut.used < 1e-9);
  // Already past the limit: nothing happens.
  assert.deepEqual(swapExactIn(pool, true, 1e18, 500, sqrtP * 1.1), { used: 0, out: 0, sqrtAfter: sqrtP });
  assert.deepEqual(swapExactIn({ sqrt: sqrtP, liquidity: 0 }, false, 1e6, 500), { used: 0, out: 0, sqrtAfter: sqrtP });
  // Buying ETH with USDC raises the price.
  const buy = swapExactIn(pool, false, 1000e6, 500);
  assert.ok(buy.sqrtAfter > sqrtP && buy.out > 0);
});

test("the Poolsmith leg's limit is the band edge at the current fee, rounded toward the oracle price", () => {
  const sellLimit = bandLimit(priceX96, fees, true);
  const buyLimit = bandLimit(priceX96, fees, false);
  const limitPrice = (l: bigint) => (l * l) / Q96;
  // The contract's own check at the same fee: selling ETH may not end below oracle * (1 - fee on buying).
  assert.ok(limitPrice(sellLimit) >= (priceX96 * (1_000_000n - BigInt(fees.buy))) / 1_000_000n);
  assert.ok(limitPrice(buyLimit) <= (priceX96 * 1_000_000n) / (1_000_000n - BigInt(fees.sell)));
  // And no more than a rounding step inside it.
  const edgeSell = (priceX96 * (1_000_000n - BigInt(fees.buy))) / 1_000_000n;
  assert.ok(limitPrice(sellLimit) - edgeSell < priceX96 / 10n ** 12n);
  // On the right side of the oracle price.
  assert.ok(sellLimit < BigInt(Math.floor(sqrtP * 2 ** 96)));
  assert.ok(buyLimit > BigInt(Math.floor(sqrtP * 2 ** 96)));
});

test("USDC only: the in-pool leg is used first, and what is kept plus what is bought matches the strategy's mix", () => {
  const amount = 20_000n * 1_000_000n;
  const q = quote("usdc", amount);
  const r = q.route;
  assert.ok(r.inPoolAmount > 0n && r.outsideAmount > 0n, "a large amount fills the in-pool leg and goes outside for the rest");
  assert.ok(r.inPoolAmount + r.outsideAmount <= amount, "never swaps more than was typed");
  assert.ok(r.inPoolLimit > 0n && r.outsideLimit > 0n);
  // The deposit is in the mix at the price after the Poolsmith leg.
  const after = swapExactIn(pools.inPool, false, Number(r.inPoolAmount), fees.buy, Number(r.inPoolLimit) / 2 ** 96);
  const mix = strategyAssets(strategy, after.sqrtAfter);
  assert.ok(Math.abs(q.eth / q.usdc - mix.eth / mix.usdc) / (mix.eth / mix.usdc) < 1e-9);
  // Everything typed is accounted for: the USDC deposited and the USDC swapped are at most the amount.
  assert.ok(q.usdc + q.swapped.inPool + q.swapped.outside <= Number(amount) * (1 + 1e-12));
  assert.ok(q.cost > 0 && q.cost < 0.01, `cost ${q.cost}`);
});

test("a small deposit stays entirely inside Poolsmith's pool and leaves the outside leg empty", () => {
  const q = quote("usdc", 200n * 1_000_000n);
  assert.ok(q.route.inPoolAmount > 0n);
  assert.equal(q.route.outsideAmount, 0n);
  assert.equal(q.route.outsideLimit, 0n);
});

test("ETH only mirrors it: sells ETH, keeps the rest, and deposits in the mix", () => {
  const amount = 30n * 10n ** 18n;
  const q = quote("eth", amount);
  assert.ok(q.route.inPoolAmount + q.route.outsideAmount <= amount);
  assert.ok(q.route.inPoolAmount > 0n);
  const after = swapExactIn(pools.inPool, true, Number(q.route.inPoolAmount), fees.sell, Number(q.route.inPoolLimit) / 2 ** 96);
  const mix = strategyAssets(strategy, after.sqrtAfter);
  assert.ok(Math.abs(q.eth / q.usdc - mix.eth / mix.usdc) / (mix.eth / mix.usdc) < 1e-9);
  assert.ok(q.eth + q.swapped.inPool + q.swapped.outside <= Number(amount) * (1 + 1e-12));
});

test("the amount is never exceeded, whatever the size, mode or slippage", () => {
  for (const mode of ["usdc", "eth"] as const) {
    for (const exp of [1, 3, 5, 7, 9, 11, 13]) {
      const amount = mode === "usdc" ? BigInt(10 ** Math.min(exp, 12)) * 1000n : BigInt(10 ** exp) * 1_000_000n;
      for (const slip of [10, 50, 300]) {
        const q = quoteZap({ s: strategy, pools, price, priceX96, mode, amountIn: amount, slipBps: slip });
        if (!isQuote(q)) continue;
        assert.ok(q.route.inPoolAmount + q.route.outsideAmount <= amount, `${mode} ${amount} ${slip}`);
        const keptAndDeposited = mode === "usdc" ? q.usdc : q.eth;
        assert.ok(keptAndDeposited + q.swapped.inPool + q.swapped.outside <= Number(amount) * (1 + 1e-12));
      }
    }
  }
});

test("the signed minimums are the expected deposit less the price protection", () => {
  const q = quote("usdc", 1_000n * 1_000_000n, pools, 100);
  assert.equal(q.minEth, BigInt(Math.floor(q.eth)) * 9_900n / 10_000n);
  assert.equal(q.minUsdc, BigInt(Math.floor(q.usdc)) * 9_900n / 10_000n);
});

test("outside pool unreadable: the Poolsmith leg alone takes what it can and larger amounts have no route", () => {
  const alone: ZapPools = { ...pools, outside: null };
  const small = quote("usdc", 100n * 1_000_000n, alone);
  assert.equal(small.route.outsideAmount, 0n);
  const big = quoteZap({ s: strategy, pools: alone, price, priceX96, mode: "usdc", amountIn: 10_000_000n * 1_000_000n, slipBps: 50 });
  assert.deepEqual(big, { failure: "no-depth" });
});

test("a pool with no liquidity in range cannot be swapped through", () => {
  const dry: ZapPools = { ...pools, inPool: { sqrt: sqrtP, liquidity: 0 }, outside: { sqrt: sqrtP, liquidity: 0, fee: 450 } };
  assert.deepEqual(quoteZap({ s: strategy, pools: dry, price, priceX96, mode: "usdc", amountIn: 1_000_000_000n, slipBps: 50 }), {
    failure: "no-depth",
  });
});

test("a pool already beyond the band edge sends everything outside", () => {
  // The Poolsmith pool sits 1% above the oracle: buying ETH there would push it further out of the band.
  const pushed: ZapPools = { ...pools, inPool: { sqrt: sqrtP * 1.005, liquidity: deep } };
  const q = quote("usdc", 1_000n * 1_000_000n, pushed);
  assert.equal(q.route.inPoolAmount, 0n);
  assert.equal(q.route.inPoolLimit, 0n);
  assert.ok(q.route.outsideAmount > 0n);
});

test("a cost above the price protection is reported, so the panel can stop it", () => {
  // Thin pools and a big amount: the swap itself costs more than 0.1%.
  const thin: ZapPools = { ...pools, inPool: { sqrt: sqrtP, liquidity: deep / 100 }, outside: { sqrt: sqrtP, liquidity: deep / 1000, fee: 450 } };
  const q = quote("usdc", 20_000n * 1_000_000n, thin, 10);
  assert.equal(q.withinProtection, false);
  const calm = quote("usdc", 100n * 1_000_000n, pools, 10);
  assert.equal(calm.withinProtection, true);
});

test("a strategy with nothing to match has no route", () => {
  const empty = { ...strategy, floorLiquidity: 0n, baseLiquidity: 0n } as StrategyData;
  assert.deepEqual(quoteZap({ s: empty, pools, price, priceX96, mode: "usdc", amountIn: 1_000_000n, slipBps: 50 }), { failure: "no-mix" });
  assert.deepEqual(quoteZap({ s: strategy, pools, price, priceX96, mode: "usdc", amountIn: 0n, slipBps: 50 }), { failure: "no-mix" });
});

// A withdrawal paying out 1 ETH and 2,000 USDC (raw units) before any swap.
const payout = { payout0: 1e18, payout1: 2000e6 };
const wq = (over: Partial<WithdrawZapInput> = {}): WithdrawZapQuote => {
  const q = quoteZapWithdraw({ pools, price, priceX96, oracleFresh: true, output: "usdc", ...payout, removedLiquidity: 0, slipBps: 50, ...over });
  assert.ok(isWithdrawQuote(q), `expected a quote, got ${JSON.stringify(q, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  return q;
};

test("withdrawing into USDC sells the ETH and keeps the USDC; the minimum is the estimate less the protection", () => {
  const q = wq();
  // Worth $4,000 before the swap; a small swap in deep pools loses only fees and a little impact.
  assert.ok(q.out < 4000e6 && q.out > 3995e6, `out ${q.out}`);
  assert.equal(q.minOut, (BigInt(Math.floor(q.out)) * 9950n) / 10_000n);
  assert.ok(q.cost > 0 && q.cost < 0.001);
  assert.equal(q.withinProtection, true);
  // The Poolsmith leg takes what fits before the band edge; the zapper sends the rest outside (outsideAmount is ignored).
  const cap = capacityToLimit(pools.inPool, true, fees.sell, Number(bandLimit(priceX96, fees, true)) / 2 ** 96);
  assert.ok(cap > 0 && cap < 1e18);
  assert.equal(q.route.inPoolAmount, BigInt(Math.floor(cap)));
  assert.ok(Math.abs(q.swapped.inPool + q.swapped.outside - 1e18) < 1e6);
  assert.equal(q.route.inPoolLimit, bandLimit(priceX96, fees, true));
  assert.equal(q.route.outsideAmount, 0n);
  assert.equal(q.route.outsideLimit, 0n);
});

test("withdrawing into ETH sells the USDC", () => {
  const q = wq({ output: "eth" });
  assert.ok(q.out < 2e18 && q.out > 1.995e18, `out ${q.out}`);
  assert.ok(q.route.inPoolAmount > 0n && q.route.inPoolAmount < 2000_000_000n);
  assert.equal(q.route.inPoolLimit, bandLimit(priceX96, fees, false));
});

test("a stale price feed sends the whole swap outside, since the zapper refuses the Poolsmith leg", () => {
  const q = wq({ oracleFresh: false });
  assert.equal(q.route.inPoolAmount, 0n);
  assert.equal(q.route.inPoolLimit, 0n);
  assert.ok(q.swapped.outside > 0);
});

test("the strategy's own liquidity leaves the pool before the swap, which shrinks the Poolsmith leg", () => {
  // A pool already at the band edge on the sell side: only liquidity changes what the leg can take.
  const near: ZapPools = { ...pools, inPool: { sqrt: sqrtP * 1.0002, liquidity: deep } };
  const before = wq({ pools: near, payout0: 100e18 });
  const after = wq({ pools: near, payout0: 100e18, removedLiquidity: deep / 2 });
  assert.ok(after.swapped.inPool < before.swapped.inPool);
  const gone = wq({ pools: near, payout0: 100e18, removedLiquidity: deep * 2 });
  assert.equal(gone.swapped.inPool, 0);
});

test("with no readable outside pool, what the Poolsmith leg cannot take has no route", () => {
  const alone: ZapPools = { ...pools, outside: null };
  // 0.1 ETH fits inside the Poolsmith leg; 1 ETH does not.
  assert.ok(isWithdrawQuote(quoteZapWithdraw({ pools: alone, price, priceX96, oracleFresh: true, output: "usdc", payout0: 0.1e18, payout1: 0, removedLiquidity: 0, slipBps: 50 })));
  assert.deepEqual(
    quoteZapWithdraw({ pools: alone, price, priceX96, oracleFresh: true, output: "usdc", ...payout, removedLiquidity: 0, slipBps: 50 }),
    { failure: "no-depth" },
  );
  assert.deepEqual(
    quoteZapWithdraw({ pools: alone, price, priceX96, oracleFresh: false, output: "usdc", ...payout, removedLiquidity: 0, slipBps: 50 }),
    { failure: "no-depth" },
  );
});

test("a payout already all in the chosen token needs no swap", () => {
  const q = wq({ payout0: 0 });
  assert.equal(q.out, 2000e6);
  assert.equal(q.cost, 0);
  assert.equal(q.route.inPoolAmount, 0n);
  assert.deepEqual(quoteZapWithdraw({ pools, price, priceX96, oracleFresh: true, output: "usdc", payout0: 0, payout1: 0, removedLiquidity: 0, slipBps: 50 }), { failure: "no-mix" });
});

test("in-range liquidity counts the floor always and the base only while the price is inside it", () => {
  assert.equal(inRangeLiquidity(strategy, sqrtP), Number(strategy.floorLiquidity + strategy.baseLiquidity));
  assert.equal(inRangeLiquidity(strategy, sqrtP * 2), Number(strategy.floorLiquidity));
});
