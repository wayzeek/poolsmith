import assert from "node:assert/strict";
import test from "node:test";
import { WEEK, countBandMoves, creatorRows, firstRegistration, displayName, isRanked, nameLabels, originalOf, rankOf, rankStrategies, rankedFrom, strategyView, type StrategyView } from "./stats.ts";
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
      launchedAt: 0,
      bandMoves: 0,
      recordPct: null,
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
      launchedAt: 0,
      bandMoves: 0,
      recordPct: null,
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
      launchedAt: now - 2 * WEEK,
      bandMoves: 0,
      recordPct: null,
    },
    market,
    now,
  );
  assert.equal(v.fees7d, 3);
  assert.equal(v.resultPct, null);
  assert.equal(v.weeks, 2);
  assert.equal(v.launchedAt, now - 2 * WEEK);
  assert.equal(v.bandMoves, 0);
});

const now = 1_800_000_000;
// A ranked view has been live a week and moved its band once; `live` and `moves` override that.
// Ranking reads recordPct; resultPct defaults to the same figure so a test that sets only one is about ranking.
const view = (id: number, smith: number, recordPct: number | null, live = WEEK, moves = 1, resultPct = recordPct): StrategyView =>
  ({ id, smith: addr(smith), weeks: Math.floor(live / WEEK), launchedAt: now - live, bandMoves: moves, recordPct, resultPct, royaltiesPaid: id, name: `S${id}` }) as unknown as StrategyView;

test("isRanked needs a week and a band move", () => {
  const v = { launchedAt: now - WEEK, bandMoves: 1, recordPct: -1 };
  assert.equal(isRanked(v, now), true);
  assert.equal(isRanked({ ...v, bandMoves: 0 }, now), false);
  assert.equal(isRanked({ ...v, launchedAt: now - WEEK + 1 }, now), false);
  assert.equal(isRanked({ ...v, recordPct: null }, now), false);
});

test("countBandMoves leaves out the forge transaction", () => {
  const logs = [
    { strategyId: 1, tx: "0xF0" as const },
    { strategyId: 1, tx: "0xa1" as const },
    { strategyId: 1, tx: "0xa2" as const },
    { strategyId: 2, tx: "0xa3" as const },
  ];
  assert.equal(countBandMoves(logs, 1, "0xf0"), 2);
  assert.equal(countBandMoves(logs, 1, undefined), 3);
});

test("rankedFrom says when, or that it waits for a move", () => {
  assert.deepEqual(rankedFrom({ launchedAt: now - 86400, bandMoves: 3, recordPct: 0 }, now), { date: now - 86400 + WEEK });
  assert.deepEqual(rankedFrom({ launchedAt: now - 2 * WEEK, bandMoves: 0, recordPct: 0 }, now), { afterMove: true });
  assert.equal(rankedFrom({ launchedAt: now - 2 * WEEK, bandMoves: 1, recordPct: 0 }, now), null);
});

test("rankStrategies ranks only ranked views, best result first", () => {
  const rows = rankStrategies([view(1, 1, -2), view(2, 1, 1, 5 * WEEK), view(3, 2, 50, 2 * WEEK, 0)], now);
  assert.deepEqual(rows.map((r) => [r.view.id, r.rank]), [[2, 1], [1, 2], [3, null]]);
});

test("rankStrategies and rankOf read the live record, not the holders' result", () => {
  const rows = rankStrategies([view(1, 1, 1, WEEK, 1, 2), view(2, 1, 2, WEEK, 1, 1)], now);
  assert.deepEqual(rows.map((r) => [r.view.id, r.rank]), [[2, 1], [1, 2]]);
  assert.equal(rankOf([view(1, 1, -1, WEEK, 1, 5)], now), "Journeyman");
  assert.equal(rankOf([view(1, 1, 1, WEEK, 1, -5)], now), "Master");
  assert.equal(isRanked({ launchedAt: now - WEEK, bandMoves: 1, recordPct: null }, now), false);
});

test("rankOf: Journeyman for a ranked strategy behind holding, Master ahead", () => {
  assert.equal(rankOf([view(1, 1, null, 0, 0)], now), "Apprentice");
  // ahead of holding, but under a week live: not ranked, so it counts for nothing yet
  assert.equal(rankOf([view(1, 1, 9, WEEK - 1)], now), "Apprentice");
  assert.equal(rankOf([view(1, 1, -1)], now), "Journeyman");
  assert.equal(rankOf([view(1, 1, 9, 2 * WEEK, 0), view(2, 1, 0.5)], now), "Master");
  const c = creatorRows([view(1, 1, null, 0, 0), view(2, 2, 3), view(3, 1, null, 0, 0)], now);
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

test("every label carries the real id, so no name can pass for another strategy", () => {
  const labels = nameLabels([
    reg(1, "0x1", false, "Active ETH"),
    reg(3, "0x2", false, " active eth"),
    reg(5, "0x5", false, "Safe ETH \u2055 #1"),
    reg(6, "0x6", false, "Calm\u202E HTE"),
    reg(7, "0x7", false, "\u3164\u2800"),
  ]);
  assert.equal(labels.get(1), "Active ETH #1");
  assert.equal(labels.get(3), "active eth #3");
  assert.equal(labels.get(5), "Safe ETH \u2055 #1 #5");
  assert.equal(labels.get(6), "Calm HTE #6");
  assert.equal(labels.get(7), "Unnamed strategy #7");
});

test("a blank-looking name falls back to a plain label", () => {
  assert.equal(displayName("\u3164\u2800"), "Unnamed strategy");
  assert.equal(displayName("Active\u200B  ETH"), "Active ETH");
});
