import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import { newestFirst, page, realMoves, stats24h, swapRow, timeAt, vaultRow, type ActivityRow, type StoredSwap } from "./activity.ts";
import type { StoredLog } from "./indexer.ts";

const Q96 = 2n ** 96n;
/** sqrtPriceX96 for a dollar price per ETH (ETH 18 decimals, USDC 6). */
const sqrtFor = (usd: number) => String(BigInt(Math.round(Math.sqrt(usd / 1e12) * Number(Q96))));

const swap = (block: number, eth: number, usdc: number, usd = 2000, fee = 195): StoredSwap => ({
  blockNumber: block,
  logIndex: 0,
  transactionHash: `0x${block.toString(16)}`,
  sender: "0x00000000000000000000000000000000000000aa",
  amount0: String(BigInt(Math.round(eth * 1e18))),
  amount1: String(BigInt(Math.round(usdc * 1e6))),
  sqrtPriceX96: sqrtFor(usd),
  fee,
});

function vaultLog(eventName: "Deposited" | "Rebalanced" | "StrategyForged", args: Record<string, unknown>, block: number, logIndex = 1): StoredLog {
  const ev = vaultAbi.find((x) => x.type === "event" && x.name === eventName)! as unknown as { inputs: readonly { name: string; type: string; indexed?: boolean }[] };
  const topics = encodeEventTopics({ abi: vaultAbi, eventName, args } as never) as Hex[];
  const data = encodeAbiParameters(
    ev.inputs.filter((i) => !i.indexed) as never,
    ev.inputs.filter((i) => !i.indexed).map((i) => args[i.name]) as never,
  );
  return { blockNumber: block, logIndex, transactionHash: "0x1", address: "0xvault", topics, data };
}

test("a block's time is interpolated between anchors and extrapolated past the last", () => {
  const anchors: [number, number][] = [[100, 1000], [200, 1100], [300, 1300]];
  assert.equal(timeAt(anchors, 150), 1050);
  assert.equal(timeAt(anchors, 250), 1200);
  assert.equal(timeAt(anchors, 100), 1000);
  assert.equal(timeAt(anchors, 400), 1500);
  assert.equal(timeAt([[100, 1000]], 110), 1010);
});

test("a swap that takes ETH out is a buy, one that pays ETH in is a sell, amounts absolute", () => {
  const buy = swapRow(swap(1, 0.5, -1000), 0);
  assert.equal(buy.kind, "buy");
  assert.equal(buy.eth, 0.5);
  assert.equal(buy.usdc, 1000);
  assert.ok(Math.abs(buy.price! - 2000) < 0.01);
  assert.equal(swapRow(swap(1, -0.5, 1000), 0).kind, "sell");
  // 1 ETH sold at $2,000 with a 0.1% fee pays $2; 0.5 ETH bought with $1,000 at 0.05% pays $0.50
  assert.ok(Math.abs(swapRow(swap(1, -1, 2000, 2000, 1000), 0).feeUsd! - 2) < 1e-6);
  assert.ok(Math.abs(swapRow(swap(1, 0.5, -1000, 2000, 500), 0).feeUsd! - 0.5) < 1e-6);
  assert.equal(swapRow(swap(1, 0, -1), 0).kind, "buy", "a swap that moves no ETH is not called a sell");
  assert.equal(buy.who, "0x00000000000000000000000000000000000000aa", "without the transaction's sender, the swap's sender stands in");
  assert.equal(swapRow({ ...swap(1, 0.5, -1000), from: "0x00000000000000000000000000000000000000ee" }, 0).who, "0x00000000000000000000000000000000000000ee");
});

test("vault logs become deposits, forges and moves; the forge's first placement and unmoved rebalances are dropped", () => {
  const dep = vaultRow(vaultLog("Deposited", { strategyId: 1n, account: "0x00000000000000000000000000000000000000bb", caller: "0x00000000000000000000000000000000000000bb", shares: 10n, amount0: 2n * 10n ** 17n, amount1: 300_000_000n }, 5), 50)!;
  assert.equal(dep.kind, "deposit");
  assert.equal(dep.eth, 0.2);
  assert.equal(dep.usdc, 300);
  const reb = (block: number, lo: number, hi: number) =>
    vaultRow(vaultLog("Rebalanced", { strategyId: 1n, caller: "0x00000000000000000000000000000000000000cc", baseLower: lo, baseUpper: hi, limitLower: 0, limitUpper: 0, oracleTick: 0, reward0: 0n, reward1: 0n }, block), block)!;
  const rows = realMoves([reb(10, -200_000, -199_000), reb(20, -200_000, -199_000), reb(30, -199_500, -198_500), dep]);
  const moves = rows.filter((r) => r.kind === "move");
  assert.equal(moves.length, 1, "the placement at 10 and the unmoved one at 20 are not moves");
  assert.equal(moves[0].blockNumber, 30);
  assert.ok(moves[0].low! < moves[0].high!);
});

test("pages run newest first, filter by kind or strategy, and continue strictly before the cursor", () => {
  const rows = ([
    ...[1, 2, 3, 4, 5].map((b) => swapRow(swap(b, 0.1, -200), b)),
    { kind: "deposit", time: 6, blockNumber: 6, logIndex: 0, tx: "", who: "x", eth: 1, usdc: 1, price: null, strategyId: 2 },
    { kind: "move", time: 7, blockNumber: 7, logIndex: 0, tx: "", who: "x", eth: 0, usdc: 0, price: 2000, strategyId: 1, low: 1900, high: 2100 },
  ] as ActivityRow[]).sort(newestFirst);
  const first = page(rows, { kind: "all" }, null, 3);
  assert.deepEqual(first.rows.map((r) => r.blockNumber), [7, 6, 5]);
  assert.equal(first.next, "5:0");
  const second = page(rows, { kind: "all" }, first.next, 3);
  assert.deepEqual(second.rows.map((r) => r.blockNumber), [4, 3, 2]);
  const last = page(rows, { kind: "all" }, second.next, 3);
  assert.deepEqual(last.rows.map((r) => r.blockNumber), [1]);
  assert.equal(last.next, null);
  assert.deepEqual(page(rows, { kind: "swaps" }, null, 10).rows.length, 5);
  assert.deepEqual(page(rows, { kind: "liquidity" }, null, 10).rows.map((r) => r.kind), ["move", "deposit"]);
  assert.deepEqual(page(rows, { kind: "strategy", id: 1 }, null, 10).rows.map((r) => r.kind), ["move"]);
});

test("24h volume counts the USDC side, fees are on what was paid in at the swap's fee, and older swaps are left out", () => {
  const now = 100_000;
  const at = (b: number) => b; // one block a second, block number = time
  const swaps = [
    swap(now - 90_000, -1, 2000, 2000, 1000), // over 24h ago: out
    swap(now - 100, -1, 2000, 2000, 1000), // sold 1 ETH for $2,000: fee 0.1% of $2,000 = $2
    swap(now - 10, 0.5, -1000, 2000, 500), // bought 0.5 ETH with $1,000: fee 0.05% of $1,000 = $0.50
  ];
  const s = stats24h(swaps, at, now);
  assert.equal(s.swaps24h, 2);
  assert.ok(Math.abs(s.volume24h - 3000) < 1e-6);
  assert.ok(Math.abs(s.fees24h - 2.5) < 1e-6);
});
