import assert from "node:assert/strict";
import test from "node:test";
import { nextHour, parse, rowsFor, serialize, toRow } from "./snapshots.ts";

const at = (h: number, m: number, s: number) => Date.UTC(2026, 10, 25, h, m, s) / 1000;
const vault = "0xAbCdEf0000000000000000000000000000000001";

const strategy = {
  baseLower: -198_000,
  baseUpper: -197_400,
  limitLower: -197_400,
  limitUpper: -197_340,
  floorLiquidity: 12_345_678_901_234_567_890n,
  baseLiquidity: 2n ** 127n + 1n,
  limitLiquidity: 0n,
  idle0: 10n ** 18n,
  idle1: 4_000_000n,
  budget0: 0n,
  budget1: 7n,
  totalShares: 2n ** 200n + 3n,
};
const row = toRow(1_764_064_800, 41_000_123n, 2n ** 159n + 5n, 3n ** 90n, [[1n, strategy]]);

test("the next whole UTC hour after a time on the hour is the following hour", () => {
  assert.equal(nextHour(at(10, 0, 0)), at(11, 0, 0));
});

test("the next whole UTC hour from just before it is that hour", () => {
  assert.equal(nextHour(at(10, 59, 59)), at(11, 0, 0));
});

test("a row keeps only the fields the app reads, ticks as numbers and uints as decimal strings", () => {
  assert.deepEqual(row, {
    time: 1_764_064_800,
    block: 41_000_123,
    sqrtPriceX96: (2n ** 159n + 5n).toString(),
    oraclePriceX96: (3n ** 90n).toString(),
    strategies: [
      {
        id: 1,
        baseLower: -198_000,
        baseUpper: -197_400,
        limitLower: -197_400,
        limitUpper: -197_340,
        floorLiquidity: "12345678901234567890",
        baseLiquidity: (2n ** 127n + 1n).toString(),
        limitLiquidity: "0",
        idle0: "1000000000000000000",
        idle1: "4000000",
        budget0: "0",
        budget1: "7",
        totalShares: (2n ** 200n + 3n).toString(),
      },
    ],
  });
});

test("a row with values past 2^53 round-trips through serialize and parse", () => {
  const file = { chainId: 1301, vault, rows: [row] };
  const back = parse(serialize(file));
  assert.deepEqual(back, file);
  assert.equal(BigInt(back!.rows[0].strategies[0].totalShares), 2n ** 200n + 3n);
});

test("unreadable or misshapen text parses to nothing", () => {
  assert.equal(parse("{not json"), undefined);
  assert.equal(parse(JSON.stringify({ chainId: 1301, vault })), undefined);
});

test("a saved file for this deployment loads its rows, whatever the vault's letter case", () => {
  const saved = { chainId: 1301, vault: vault.toLowerCase(), rows: [row] };
  assert.deepEqual(rowsFor(saved, { chainId: 1301, vault }), [row]);
});

test("a saved file for another vault or chain loads as empty", () => {
  const saved = { chainId: 1301, vault, rows: [row] };
  assert.deepEqual(rowsFor(saved, { chainId: 1301, vault: "0x0000000000000000000000000000000000000002" }), []);
  assert.deepEqual(rowsFor(saved, { chainId: 31337, vault }), []);
});
