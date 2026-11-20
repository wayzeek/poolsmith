import assert from "node:assert/strict";
import test from "node:test";
import { MIN_RECORD_WEEKS, WEEK, creatorRows, firstRegistration, nameLabels, originalOf, rankOf, rankStrategies, strategyView, type StrategyView } from "./stats.ts";
import type { AccountData, StrategyData } from "./types.ts";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;

// A strategy holding only USDC idle, so its value does not depend on the pool maths: 1,000 USDC for 1,000 shares.
const strat = (over: Partial<StrategyData> = {}): StrategyData =>
  ({
    id: 1,
    smith: addr(1),
    forgedAt: 0n,
    retired: false,
    hallmark: "0x01",
    config: { royaltyE6: 200000 },
    baseLower: -2,
    baseUpper: 2,
    limitLower: 0,
    limitUpper: 0,
    floorLiquidity: 0n,
    baseLiquidity: 0n,
    limitLiquidity: 0n,
    idle0: 0n,
    idle1: 1_000_000_000n,
    budget0: 0n,
    budget1: 0n,
    totalShares: 1000n,
    ...over,
  }) as unknown as StrategyData;
const acct = (shares: bigint, basis1: bigint): AccountData => ({ shares, basis0: 0n, basis1, realised: 0n, charged: 0n, carry: 0n, lastDepositBlock: 0n });
const market = { price: 1e-9, sqrtPool: 1, staleness: 0 };

test("TVL, depositors and open status come from state; result is the holders' ahead-or-behind net of the cut", () => {
  const v = strategyView(
    {
      strategy: strat(),
      name: "A",
      // 500 of 1000 shares are worth 500 USDC; they were put in as 400 USDC, so 100 ahead and a 20% cut of 100
      holders: [{ account: addr(2), data: acct(500n, 400_000_000n) }],
      withdrawals: [],
      fees: [],
    },
    market,
    10,
  );
  assert.equal(v.tvl, 1000);
  assert.equal(v.depositors, 1);
  assert.equal(v.status, "open");
  assert.ok(Math.abs((v.resultPct as number) - 20) < 1e-9, `got ${v.resultPct}`); // (100 - 20) / 400
});

test("realised withdrawals count: a holder who left behind drags the strategy's result down", () => {
  const v = strategyView(
    {
      strategy: strat({ totalShares: 500n, idle1: 500_000_000n }),
      name: "A",
      holders: [{ account: addr(2), data: acct(500n, 500_000_000n) }],
      // withdrew 90 USDC worth against 100 held: -10
      withdrawals: [{ strategyId: 1, account: addr(3), payout0: 0n, payout1: 90_000_000n, royalty0: 0n, royalty1: 0n, resultVsHold: -10_000_000n, priceX96: 0n }],
      fees: [],
    },
    market,
    10,
  );
  assert.ok(Math.abs((v.resultPct as number) - (-10 / 600) * 100) < 1e-9);
});

test("fees count only inside the last 7 days and a nobody-measured strategy has no result", () => {
  const now = 10 * WEEK;
  const v = strategyView(
    {
      strategy: strat({ forgedAt: BigInt(now - 2 * WEEK) }),
      name: "A",
      holders: [],
      withdrawals: [],
      fees: [
        { strategyId: 1, fee0: 0n, fee1: 3_000_000n, time: now - 3600 },
        { strategyId: 1, fee0: 0n, fee1: 9_000_000n, time: now - WEEK - 1 },
      ],
    },
    market,
    now,
  );
  assert.equal(v.fees7d, 3);
  assert.equal(v.resultPct, null);
  assert.equal(v.weeks, 2);
});

const view = (id: number, smith: number, weeks: number, resultPct: number | null): StrategyView =>
  ({ id, smith: addr(smith), weeks, resultPct, royaltiesPaid: id, name: `S${id}` }) as unknown as StrategyView;

test("rankings: ranked only with the minimum record, best result first; the rest say how many weeks to go", () => {
  const rows = rankStrategies([view(1, 1, MIN_RECORD_WEEKS, -2), view(2, 1, MIN_RECORD_WEEKS + 5, 4), view(3, 2, 1, 50), view(4, 2, 0, null)]);
  assert.deepEqual(rows.map((r) => [r.view.id, r.rank, r.weeksToGo]), [[2, 1, 0], [1, 2, 0], [3, null, MIN_RECORD_WEEKS - 1], [4, null, MIN_RECORD_WEEKS]]);
});

test("creator ranks come only from records: Apprentice, Journeyman, Master", () => {
  assert.equal(rankOf([view(1, 1, 0, null)]), "Apprentice");
  assert.equal(rankOf([view(1, 1, MIN_RECORD_WEEKS, -1)]), "Journeyman");
  assert.equal(rankOf([view(1, 1, 1, 9), view(2, 1, MIN_RECORD_WEEKS, 0.5)]), "Master");
  const c = creatorRows([view(1, 1, 0, null), view(2, 2, MIN_RECORD_WEEKS, 3), view(3, 1, 0, null)]);
  assert.deepEqual(c.map((r) => [r.rank, r.strategies.length, r.earned]), [["Master", 1, 2], ["Apprentice", 2, 4]]);
});

const reg = (id: number, hallmark: string, isCopy: boolean, name = `S${id}`): StrategyView =>
  ({ id, hallmark, name, strategy: { isCopy } }) as unknown as StrategyView;

test("the first registration of a hallmark is the lowest id that shares it, and only later ones are copies", () => {
  const views = [reg(5, "0xAA", true), reg(2, "0xaa", false), reg(3, "0xbb", false), reg(9, "0xAA", true)];
  assert.equal(firstRegistration(views, "0xaa")?.id, 2);
  assert.equal(originalOf(views, views[0])?.id, 2);
  assert.equal(originalOf(views, views[3])?.id, 2);
  assert.equal(originalOf(views, views[1]), undefined);
  assert.equal(originalOf(views, views[2]), undefined);
  assert.equal(firstRegistration(views, "0xcc"), undefined);
});

test("a name used twice shows the id, spoofing included, and a unique one stays plain", () => {
  const labels = nameLabels([reg(1, "0x1", false, "Active ETH"), reg(3, "0x2", false, " active eth"), reg(4, "0x3", false, "Steady ETH")]);
  assert.equal(labels.get(1), "Active ETH · #1");
  assert.equal(labels.get(3), "active eth · #3");
  assert.equal(labels.get(4), "Steady ETH");
});

test("names that look the same share a label: zero-width characters, doubled spaces, full-width forms and case do not hide a clash", () => {
  const labels = nameLabels([reg(1, "0x1", false, "Active ETH"), reg(2, "0x2", false, "Active\u200B  ETH"), reg(3, "0x3", false, "ＡＣＴＩＶＥ ETH"), reg(4, "0x4", false, "Other")]);
  assert.match(labels.get(1)!, /#1$/);
  assert.match(labels.get(2)!, /#2$/);
  assert.match(labels.get(3)!, /#3$/);
  assert.equal(labels.get(4), "Other");
});

test("a name that imitates an id marker, or hides direction characters, always shows its real id", () => {
  const labels = nameLabels([reg(1, "0x1", false, "Active ETH"), reg(5, "0x5", false, "Safe ETH · #1"), reg(6, "0x6", false, "Calm\u202E HTE")]);
  assert.equal(labels.get(1), "Active ETH");
  assert.equal(labels.get(5), "Safe ETH · #1 · #5");
  assert.equal(labels.get(6), "Calm HTE");
});
