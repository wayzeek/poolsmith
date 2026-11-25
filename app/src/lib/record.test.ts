import assert from "node:assert/strict";
import test from "node:test";
import type { DepositLog } from "./chain-data.ts";
import type { Deployment } from "./chains.ts";
import { priceFromX96 } from "./liquidity.ts";
import { feesPerShare, launchOf, LOCKED_SHARES, liveRecord, parseSnapshotRows, recordSeries, valuePerShare, type SupplyEvent } from "./record.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const launch = { time: 0, eth: 1e15, usdc: 2e6, price: 2e-9 }; // a share = 0.001 ETH ($2) + $2 = $4 at $2,000

test("liveRecord: unchanged price and value is level with holding", () => {
  const r = liveRecord(launch, { valuePerShare: 4e6, price: 2e-9 }, 0, 0)!;
  near(r.worth, 1000); near(r.hold, 1000); near(r.diff, 0);
});

test("liveRecord: ETH up 10%, value per share 4.1 USDC, fees 0.04 per share", () => {
  const r = liveRecord(launch, { valuePerShare: 4.1e6, price: 2.2e-9 }, 0.04e6, 100_000)!; // behind, so no cut
  near(r.hold, 1050); near(r.worth, 1025); near(r.diff, -25); near(r.fees, 10); near(r.band, -35); near(r.cut, 0);
  near(r.diffPct, (1025 / 1050 - 1) * 100);
});

test("liveRecord takes the cut only from a gain over holding", () => {
  const r = liveRecord(launch, { valuePerShare: 4.4e6, price: 2e-9 }, 0, 100_000)!; // gross 1100, hold 1000, 10% cut
  near(r.cut, 10); near(r.worth, 1090); near(r.diff, 90); near(r.band, 100);
});

test("liveRecord returns null once everyone has withdrawn", () => assert.equal(liveRecord(launch, { valuePerShare: 0, price: 2e-9 }, 0, 0), null));
test("liveRecord returns null without a price", () => assert.equal(liveRecord(launch, { valuePerShare: 4e6, price: 0 }, 0, 0), null));
test("liveRecord returns null when the launch share was worth nothing", () =>
  assert.equal(liveRecord({ ...launch, eth: 0, usdc: 0 }, { valuePerShare: 4e6, price: 2e-9 }, 0, 0), null));

test("feesPerShare follows supply from the locked shares", () => {
  // Supply starts at LOCKED_SHARES (1e9). Forge deposit 1e9 (supply 2e9), fee 10 USDC (0.005 per share), deposit 2e9
  // (supply 4e9), fee 0.005 ETH = $10 at 2e-9 (0.0025 per share), withdraw 3e9 (supply 1e9), fee 5 USDC (0.005 per share).
  // Listed out of order: the walk sorts by (block, logIndex).
  const events: SupplyEvent[] = [
    { kind: "fee", fee0: 0n, fee1: 5_000_000n, block: 9n, logIndex: 0 },
    { kind: "withdraw", shares: 3_000_000_000n, block: 8n, logIndex: 3 },
    { kind: "fee", fee0: 5_000_000_000_000_000n, fee1: 0n, block: 8n, logIndex: 1 },
    { kind: "deposit", shares: 2_000_000_000n, block: 8n, logIndex: 0 },
    { kind: "fee", fee0: 0n, fee1: 10_000_000n, block: 5n, logIndex: 7 },
    { kind: "deposit", shares: 1_000_000_000n, block: 5n, logIndex: 2 },
  ];
  near(feesPerShare(events, 2e-9), 0.0125);
});

test("feesPerShare still counts fees over the locked shares once every depositor has withdrawn", () => {
  const events: SupplyEvent[] = [
    { kind: "deposit", shares: 4_000_000_000n, block: 1n, logIndex: 0 },
    { kind: "withdraw", shares: 4_000_000_000n, block: 2n, logIndex: 0 },
    { kind: "fee", fee0: 0n, fee1: 3_000_000n, block: 3n, logIndex: 0 },
  ];
  assert.equal(LOCKED_SHARES, 1_000_000_000n);
  near(feesPerShare(events, 2e-9), 3e6 / 1e9);
});

test("launchOf takes the earliest deposit and divides by its shares; null with none", () => {
  const dep = (block: bigint, logIndex: number, shares: bigint, amount0: bigint, amount1: bigint): DepositLog => ({
    strategyId: 1,
    account: "0x0000000000000000000000000000000000000001",
    shares,
    amount0,
    amount1,
    block,
    logIndex,
  });
  const deposits = [dep(7n, 0, 1n, 9n, 9n), dep(5n, 4, 10n, 50n, 70n), dep(5n, 2, 1_000n, 1_000_000_000_000_000_000n, 2_000_000_000n)];
  const prices = new Map([[5n, 2e-9], [7n, 3e-9]]);
  const times = new Map([[5n, 1_700_000_000], [7n, 1_700_000_100]]);
  const l = launchOf(deposits, (b) => prices.get(b)!, (b) => times.get(b)!)!;
  assert.deepEqual(l, { time: 1_700_000_000, eth: 1e15, usdc: 2e6, price: 2e-9 });
  assert.equal(launchOf([], () => 1, () => 1), null);
});

test("recordSeries without snapshots is launch to now", () => {
  const s = recordSeries(launch, [], { time: 100, valuePerShare: 4.1e6, price: 2.2e-9 });
  assert.deepEqual(s.times, [0, 100]);
  assert.equal(s.putIn, 1000);
  near(s.strat[0], 1000); near(s.hold[0], 1000);
  near(s.strat[1], 1025); near(s.hold[1], 1050);
  assert.equal(s.strat.length, 2); assert.equal(s.hold.length, 2);
});

test("recordSeries puts one point per snapshot between launch and now", () => {
  const s = recordSeries(launch, [{ time: 50, valuePerShare: 4.4e6, price: 2e-9 }, { time: 70, valuePerShare: 3.6e6, price: 1.8e-9 }], {
    time: 100,
    valuePerShare: 4e6,
    price: 2e-9,
  });
  assert.deepEqual(s.times, [0, 50, 70, 100]);
  [1000, 1100, 900, 1000].forEach((v, i) => near(s.strat[i], v));
  [1000, 1000, 950, 1000].forEach((v, i) => near(s.hold[i], v));
});

test("valuePerShare divides the strategy's worth by its supply, and is 0 with no shares", () => {
  // Only idle balances and the keeper budget, so the worth is exact: 0.2 ETH ($400) + $400 over 100 shares.
  const s = {
    floorLiquidity: 0n,
    baseLiquidity: 0n,
    limitLiquidity: 0n,
    baseLower: -600,
    baseUpper: 600,
    limitLower: 0,
    limitUpper: 0,
    idle0: 150_000_000_000_000_000n,
    idle1: 300_000_000n,
    budget0: 50_000_000_000_000_000n,
    budget1: 100_000_000n,
    totalShares: 100n,
  };
  near(valuePerShare(s, 1, 2e-9), 8e6);
  assert.equal(valuePerShare({ ...s, totalShares: 0n }, 1, 2e-9), 0);
});

test("recordSeries sorts snapshots by time and drops any outside launch to now", () => {
  const s = recordSeries({ ...launch, time: 10 }, [
    { time: 70, valuePerShare: 3.6e6, price: 1.8e-9 },
    { time: 5, valuePerShare: 9e6, price: 9e-9 },
    { time: 50, valuePerShare: 4.4e6, price: 2e-9 },
    { time: 120, valuePerShare: 9e6, price: 9e-9 },
  ], { time: 100, valuePerShare: 4e6, price: 2e-9 });
  assert.deepEqual(s.times, [10, 50, 70, 100]);
  [1000, 1100, 900, 1000].forEach((v, i) => near(s.strat[i], v));
  [1000, 1000, 950, 1000].forEach((v, i) => near(s.hold[i], v));
});

test("parseSnapshotRows values a stored row like the strategy it was read from, and ignores another vault or chain", () => {
  const d = { vault: "0x00000000000000000000000000000000000000aA" } as unknown as Deployment;
  const held = {
    floorLiquidity: 1_000_000_000_000n,
    baseLiquidity: 3_000_000_000_000n,
    limitLiquidity: 500_000_000_000n,
    baseLower: -201_000,
    baseUpper: -199_000,
    limitLower: -200_400,
    limitUpper: -200_100,
    idle0: 1_000_000_000_000_000n,
    idle1: 2_000_000n,
    budget0: 3_000_000_000_000n,
    budget1: 40_000n,
    totalShares: 5_000_000_000_000n,
  };
  const sqrtPriceX96 = 3_543_191_142_285_914_205_922_034n; // about $2,000 per ETH
  const oraclePriceX96 = 158_456_325_028_528_675_187_087n; // 2e-9 USDC raw per wei in Q96
  const str = (x: bigint | number) => (typeof x === "bigint" ? x.toString() : x);
  const row = {
    time: 1_800_000_000,
    block: 123,
    sqrtPriceX96: sqrtPriceX96.toString(),
    oraclePriceX96: oraclePriceX96.toString(),
    strategies: [{ id: 3, ...Object.fromEntries(Object.entries(held).map(([k, x]) => [k, str(x)])) }],
  };
  const body = { chainId: 84532, vault: "0x00000000000000000000000000000000000000aa", rows: [row] };
  const [p] = parseSnapshotRows(body, d, 84532);
  const sqrtPool = Number(sqrtPriceX96) / 2 ** 96;
  const price = priceFromX96(oraclePriceX96);
  assert.equal(p.time, 1_800_000_000);
  assert.equal(p.sqrtPool, sqrtPool);
  assert.equal(p.price, price);
  assert.ok(valuePerShare(held, sqrtPool, price) > 0);
  assert.equal(p.valuePerShare.get(3), valuePerShare(held, sqrtPool, price));
  assert.deepEqual(parseSnapshotRows({ ...body, vault: "0x00000000000000000000000000000000000000bb" }, d, 84532), []);
  assert.deepEqual(parseSnapshotRows(body, d, 1), []);
  assert.deepEqual(parseSnapshotRows(null, d, 84532), []);
  // The vault reads price 0 when its feed is broken; such an hour cannot be valued, so it is left out.
  assert.deepEqual(parseSnapshotRows({ ...body, rows: [{ ...row, oraclePriceX96: "0" }, row] }, d, 84532).map((x) => x.time), [1_800_000_000]);
  assert.equal(parseSnapshotRows({ ...body, rows: [{ ...row, oraclePriceX96: "0" }] }, d, 84532).length, 0);
});
