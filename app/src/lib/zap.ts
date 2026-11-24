import { strategyAssets } from "./liquidity.ts";
import { minusBps } from "./slippage.ts";
import type { StrategyData } from "./types.ts";

/**
 * The route for a deposit paid in one token. Part of it is swapped into the strategy's other token, first through
 * Poolsmith's own pool as far as the no-arbitrage band allows, then through the plain outside ETH/USDC pool; the rest
 * is kept, and the vault takes both in the strategy's mix. The contract's `Route` is what comes out.
 *
 * Everything here is an estimate from the pools' current liquidity. The signed minimums (not these estimates) are what
 * the vault enforces, so a wrong estimate costs a failed transaction, never a worse deposit.
 */

const Q96 = 2n ** 96n;
const Q96_NUM = 2 ** 96;
const ONE_E6 = 1_000_000n;


/** What the app knows about one v4 pool: its sqrt price and in-range liquidity as plain numbers, raw token units. */
export type PoolState = { sqrt: number; liquidity: number };

export type ZapPools = {
  /** Poolsmith's own pool, at its current price. */
  inPool: PoolState;
  /** Fees the hook charges now, in millionths: `sell` for selling ETH, `buy` for buying it. */
  fees: { sell: number; buy: number };
  /** The plain pool behind the outside leg, with its fee in millionths; null when it could not be read. */
  outside: (PoolState & { fee: number }) | null;
};

export type Route = {
  inPoolAmount: bigint;
  inPoolLimit: bigint;
  outsideAmount: bigint;
  outsideLimit: bigint;
};

export type ZapQuote = {
  route: Route;
  /** What the deposit is expected to take, in raw units (wei, USDC 6 decimals). */
  eth: number;
  usdc: number;
  /** The least the vault may accept, which the depositor signs. */
  minEth: bigint;
  minUsdc: bigint;
  /** Value put in against value deposited, at the oracle price: 0.002 means 0.2% goes to fees and price impact. */
  cost: number;
  /** True when the cost is no more than the price protection, so the minimums can be met. */
  withinProtection: boolean;
  /** Input swapped, split by pool. */
  swapped: { inPool: number; outside: number };
};

export type ZapFailure = "no-depth" | "no-mix";

export type ZapInput = {
  s: StrategyData;
  pools: ZapPools;
  /** The oracle's price: USDC raw per wei as a number, and as the contract's Q96 value. */
  price: number;
  priceX96: bigint;
  /** "usdc" pays with USDC (swaps part into ETH), "eth" pays with ETH. */
  mode: "usdc" | "eth";
  /** The typed amount in raw units: the most that is ever spent. */
  amountIn: bigint;
  slipBps: number;
};

/** Floor of the square root of a bigint. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError("negative");
  if (n < 2n) return n;
  // A float estimate is good to about 16 digits and each Newton step doubles that, so a few steps are exact.
  let x = BigInt(Math.floor(Math.sqrt(Number(n)))) || 1n;
  for (let i = 0; i < 6; i++) x = (x + n / x) >> 1n;
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}

/**
 * The price limit (Q64.96 sqrt) for the Poolsmith leg: the band edge at the hook's fee now. Selling ETH lowers the price,
 * down to oracle * (1 - fee on buying); buying ETH raises it, up to oracle / (1 - fee on selling). Rounded toward the
 * oracle price. The hook's fee changes from block to block, so the contract moves this limit to the edge at the fee in
 * force when the transaction lands, and sends any input the leg then leaves unswapped through the outside pool: a fee
 * that moved in between shifts the split a little instead of failing the transaction.
 */
export function bandLimit(priceX96: bigint, fees: { sell: number; buy: number }, zeroForOne: boolean): bigint {
  if (zeroForOne) {
    const edge = (priceX96 * (ONE_E6 - BigInt(fees.buy))) / ONE_E6;
    return isqrt(edge * Q96) + 1n;
  }
  const edge = (priceX96 * ONE_E6) / (ONE_E6 - BigInt(fees.sell));
  return isqrt(edge * Q96) - 1n;
}

export type SwapResult = { used: number; out: number; sqrtAfter: number };

/**
 * An exact-input swap through constant liquidity, as v4 does it inside one range: the fee comes off the input, and the
 * swap stops at `limit` (a sqrt price) with the rest of the input unused.
 */
export function swapExactIn(pool: PoolState, zeroForOne: boolean, amountIn: number, feePpm: number, limit?: number): SwapResult {
  const { sqrt: p, liquidity: L } = pool;
  if (!(L > 0) || !(amountIn > 0)) return { used: 0, out: 0, sqrtAfter: p };
  const keep = 1 - feePpm / 1e6;
  const net = amountIn * keep;
  if (zeroForOne) {
    // ETH in: the price falls. 1/sqrt' = 1/sqrt + net/L.
    let end = (L * p) / (L + net * p);
    let usedNet = net;
    if (limit !== undefined && end < limit) {
      if (p <= limit) return { used: 0, out: 0, sqrtAfter: p };
      end = limit;
      usedNet = L * (1 / limit - 1 / p);
    }
    return { used: usedNet / keep, out: L * (p - end), sqrtAfter: end };
  }
  // USDC in: the price rises. sqrt' = sqrt + net/L.
  let end = p + net / L;
  let usedNet = net;
  if (limit !== undefined && end > limit) {
    if (p >= limit) return { used: 0, out: 0, sqrtAfter: p };
    end = limit;
    usedNet = L * (limit - p);
  }
  return { used: usedNet / keep, out: L * (1 / p - 1 / end), sqrtAfter: end };
}

/** Input (fee included) that moves a pool's price all the way to `limit`; zero when it is already there or beyond. */
export function capacityToLimit(pool: PoolState, zeroForOne: boolean, feePpm: number, limit: number): number {
  const { sqrt: p, liquidity: L } = pool;
  if (!(L > 0)) return 0;
  const keep = 1 - feePpm / 1e6;
  if (zeroForOne) return p <= limit ? 0 : (L * (1 / limit - 1 / p)) / keep;
  return p >= limit ? 0 : (L * (limit - p)) / keep;
}

const toQ96 = (x: number) => BigInt(Math.floor(x * Q96_NUM));

/**
 * Splits `amountIn` of one token between what is kept and what is swapped so that, after the swaps, the two tokens are in
 * the strategy's mix. The mix itself depends on the pool price (a strategy's ETH-to-USDC ratio moves with it), and the
 * Poolsmith leg moves that price before the vault deposits, so the mix is read at the price after that leg.
 *
 * Returns a reason instead of a quote when the strategy has no mix to match or the pools cannot take the swap.
 */
export function quoteZap(input: ZapInput): ZapQuote | { failure: ZapFailure } {
  const { s, pools, price, priceX96, mode, amountIn, slipBps } = input;
  const zeroForOne = mode === "eth";
  const A = Number(amountIn);
  if (!(A > 0)) return { failure: "no-mix" };

  const inFee = zeroForOne ? pools.fees.sell : pools.fees.buy;
  const limitX96 = bandLimit(priceX96, pools.fees, zeroForOne);
  const limit = Number(limitX96) / Q96_NUM;
  const cap = capacityToLimit(pools.inPool, zeroForOne, inFee, limit);

  /** What swapping x of the input yields, and the mix the vault will see afterwards. */
  const run = (x: number) => {
    const x1 = Math.min(x, cap);
    const x2 = x - x1;
    const a = swapExactIn(pools.inPool, zeroForOne, x1, inFee, limit);
    const b = pools.outside && x2 > 0 ? swapExactIn(pools.outside, zeroForOne, x2, pools.outside.fee) : null;
    const got = a.out + (b?.out ?? 0);
    // Anything a leg could not use stays with the depositor, as input.
    const kept = A - a.used - (b?.used ?? 0);
    return { x1, x2, a, b, got, kept, mix: strategyAssets(s, a.sqrtAfter) };
  };

  // The most the pools can swap: all of it when the outside pool is readable, only the Poolsmith leg's capacity otherwise.
  const hi = pools.outside ? A : Math.min(A, cap);
  if (!(hi > 0)) return { failure: "no-depth" };
  const gap = (x: number) => {
    const r = run(x);
    const eth = zeroForOne ? r.kept : r.got;
    const usdc = zeroForOne ? r.got : r.kept;
    // Positive when there is more ETH than the mix asks for per USDC.
    return eth * r.mix.usdc - usdc * r.mix.eth;
  };
  const mix0 = strategyAssets(s, pools.inPool.sqrt);
  if (!(mix0.eth > 0) || !(mix0.usdc > 0)) return { failure: "no-mix" };

  // Swapping more USDC raises ETH and lowers USDC, so the gap rises with x; swapping ETH does the opposite.
  const rising = !zeroForOne;
  let lo = 0;
  let top = hi;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + top) / 2;
    const g = gap(mid);
    if (g === 0) {
      lo = top = mid;
      break;
    }
    if (g > 0 === rising) top = mid;
    else lo = mid;
  }
  const x = (lo + top) / 2;
  // The balance point must lie inside what the pools can take; a pool with no liquidity in range never reaches it.
  const edge = gap(hi);
  if (rising ? edge < 0 : edge > 0) return { failure: "no-depth" };

  const r = run(x);
  const inPoolAmount = BigInt(Math.floor(r.x1));
  const outsideAmount = BigInt(Math.floor(r.x2));
  // The contract refuses a split larger than the input; the floors keep it below.
  if (inPoolAmount + outsideAmount > amountIn) return { failure: "no-depth" };

  const ethHave = zeroForOne ? r.kept : r.got;
  const usdcHave = zeroForOne ? r.got : r.kept;
  // The vault takes the scarcer side in full and the other in the mix's proportion; the rest comes back.
  const eth = Math.min(ethHave, (usdcHave * r.mix.eth) / r.mix.usdc);
  const usdc = (eth * r.mix.usdc) / r.mix.eth;
  const minEth = minusBps(eth, slipBps) ?? 0n;
  const minUsdc = minusBps(usdc, slipBps) ?? 0n;

  const worthIn = zeroForOne ? A * price : A;
  const worthOut = eth * price + usdc;
  const cost = worthIn > 0 ? Math.max(0, 1 - worthOut / worthIn) : 0;

  let outsideLimit = 0n;
  if (r.b && r.x2 > 0) {
    // The outside leg may end at most `slip` further along than expected: the price moves by the same share it falls or
    // rises, and a sqrt price moves by half of it.
    const f = Math.sqrt(1 + (zeroForOne ? -1 : 1) * (slipBps / 10_000));
    outsideLimit = toQ96(r.b.sqrtAfter * f);
  }

  return {
    route: { inPoolAmount, inPoolLimit: inPoolAmount > 0n ? limitX96 : 0n, outsideAmount, outsideLimit },
    eth,
    usdc,
    minEth,
    minUsdc,
    cost,
    withinProtection: cost <= slipBps / 10_000,
    swapped: { inPool: r.x1, outside: r.x2 },
  };
}

export const isQuote = (q: ZapQuote | { failure: ZapFailure }): q is ZapQuote => "route" in q;

export type WithdrawZapInput = {
  pools: ZapPools;
  /** The oracle's price: USDC raw per wei as a number, and as the contract's Q96 value. */
  price: number;
  priceX96: bigint;
  /**
   * False when the zapper would refuse the Poolsmith leg (no oracle reading, or one older than a heartbeat): the whole
   * swap then goes through the outside pool.
   */
  oracleFresh: boolean;
  /** The token the depositor receives. */
  output: "eth" | "usdc";
  /** The vault's estimated payout after the creator's cut, raw units. */
  payout0: number;
  payout1: number;
  /** In-range liquidity this withdrawal takes out of the Poolsmith pool before the swap runs. */
  removedLiquidity: number;
  slipBps: number;
};

export type WithdrawZapQuote = {
  route: Route;
  /** What the depositor is expected to receive, raw units of the output token. */
  out: number;
  /** The least the depositor's balance must rise by, which they sign. */
  minOut: bigint;
  /** Value paid out against value received, at the oracle price: 0.002 means 0.2% goes to fees and price impact. */
  cost: number;
  withinProtection: boolean;
  swapped: { inPool: number; outside: number };
};

/**
 * The route for a withdrawal paid out in one token. The vault pays both tokens to the zapper, which sells the one the
 * depositor did not pick, through Poolsmith's own pool as far as the no-arbitrage band allows and the plain outside pool
 * for the rest. The strategy's slice has already left the Poolsmith pool by then, so that pool is read with less
 * liquidity. The outside leg gets no price limit: the signed minimum bounds the outcome, as `zapWithdraw` expects.
 */
export function quoteZapWithdraw(input: WithdrawZapInput): WithdrawZapQuote | { failure: ZapFailure } {
  const { pools, price, priceX96, oracleFresh, output, payout0, payout1, removedLiquidity, slipBps } = input;
  const zeroForOne = output === "usdc";
  const toSell = Math.max(0, zeroForOne ? payout0 : payout1);
  const kept = Math.max(0, zeroForOne ? payout1 : payout0);
  const worthIn = payout0 * price + payout1;
  if (!(worthIn > 0)) return { failure: "no-mix" };

  const inFee = zeroForOne ? pools.fees.sell : pools.fees.buy;
  const inPool: PoolState = { sqrt: pools.inPool.sqrt, liquidity: Math.max(0, pools.inPool.liquidity - removedLiquidity) };
  const limitX96 = bandLimit(priceX96, pools.fees, zeroForOne);
  const limit = Number(limitX96) / Q96_NUM;
  const x1 = oracleFresh ? Math.min(toSell, capacityToLimit(inPool, zeroForOne, inFee, limit)) : 0;
  const a = swapExactIn(inPool, zeroForOne, x1, inFee, limit);
  // The contract sends whatever the Poolsmith leg leaves unswapped through the outside pool too.
  const x2 = toSell - a.used;
  if (x2 > 0 && !pools.outside) return { failure: "no-depth" };
  const b = pools.outside && x2 > 0 ? swapExactIn(pools.outside, zeroForOne, x2, pools.outside.fee) : null;

  const out = kept + a.out + (b?.out ?? 0);
  if (!Number.isFinite(out) || !Number.isFinite(x1)) return { failure: "no-depth" };
  const minOut = minusBps(out, slipBps) ?? 0n;
  const worthOut = zeroForOne ? out : out * price;
  const cost = Math.max(0, 1 - worthOut / worthIn);
  const inPoolAmount = BigInt(Math.floor(x1));

  return {
    route: { inPoolAmount, inPoolLimit: inPoolAmount > 0n ? limitX96 : 0n, outsideAmount: 0n, outsideLimit: 0n },
    out,
    minOut,
    cost,
    withinProtection: cost <= slipBps / 10_000,
    swapped: { inPool: a.used, outside: b?.used ?? 0 },
  };
}

export const isWithdrawQuote = (q: WithdrawZapQuote | { failure: ZapFailure }): q is WithdrawZapQuote => "route" in q;
