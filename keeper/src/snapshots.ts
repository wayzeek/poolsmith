// Takes one snapshot of every strategy each whole UTC hour and keeps them in a JSON file, so the app can chart a
// strategy's value per share against holding since launch. A row holds only what the app's strategyAssets and
// valuePerShare read, all at one block. There is no backfill: history starts when this first runs, and the app draws
// a straight line from launch to the first row.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Address, Hex, PublicClient } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import { log, shortMessage, type Config } from "./config.ts";
import { poolSlot, readPoolSqrt } from "./pool.ts";

export type SnapStrategy = {
  id: number;
  baseLower: number;
  baseUpper: number;
  limitLower: number;
  limitUpper: number;
  floorLiquidity: string;
  baseLiquidity: string;
  limitLiquidity: string;
  idle0: string;
  idle1: string;
  budget0: string;
  budget1: string;
  totalShares: string;
};

export type SnapshotRow = { time: number; block: number; sqrtPriceX96: string; oraclePriceX96: string; strategies: SnapStrategy[] };

export type SnapshotFile = { chainId: number; vault: string; rows: SnapshotRow[] };

/** The strategy fields as `getStrategy` returns them: ticks as numbers, liquidity and amounts as bigints. */
export type StrategyRead = {
  baseLower: number;
  baseUpper: number;
  limitLower: number;
  limitUpper: number;
  floorLiquidity: bigint;
  baseLiquidity: bigint;
  limitLiquidity: bigint;
  idle0: bigint;
  idle1: bigint;
  budget0: bigint;
  budget1: bigint;
  totalShares: bigint;
};

/** A failed snapshot is tried once more after this long, then left until the next hour. */
const RETRY_MS = 60_000;
const HOUR = 3600;

/** The next whole UTC hour strictly after `nowSec`, in seconds. */
export function nextHour(nowSec: number): number {
  return (Math.floor(nowSec / HOUR) + 1) * HOUR;
}

/** Copies the reads into a stored row, picking only the fields the app reads; uints become decimal strings. */
export function toRow(time: number, block: bigint, sqrtPriceX96: bigint, oraclePriceX96: bigint, strategies: [bigint, StrategyRead][]): SnapshotRow {
  return {
    time,
    block: Number(block),
    sqrtPriceX96: sqrtPriceX96.toString(),
    oraclePriceX96: oraclePriceX96.toString(),
    strategies: strategies.map(([id, s]) => ({
      id: Number(id),
      baseLower: s.baseLower,
      baseUpper: s.baseUpper,
      limitLower: s.limitLower,
      limitUpper: s.limitUpper,
      floorLiquidity: s.floorLiquidity.toString(),
      baseLiquidity: s.baseLiquidity.toString(),
      limitLiquidity: s.limitLiquidity.toString(),
      idle0: s.idle0.toString(),
      idle1: s.idle1.toString(),
      budget0: s.budget0.toString(),
      budget1: s.budget1.toString(),
      totalShares: s.totalShares.toString(),
    })),
  };
}

export function serialize(file: SnapshotFile): string {
  return JSON.stringify(file);
}

/** The saved file, or undefined when the text is not JSON or lacks the deployment header and rows. */
export function parse(text: string): SnapshotFile | undefined {
  let saved: Partial<SnapshotFile>;
  try {
    saved = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof saved?.chainId !== "number" || typeof saved.vault !== "string" || !Array.isArray(saved.rows)) return undefined;
  return saved as SnapshotFile;
}

/** The saved rows when the file is for this chain and vault; a file left by another deployment gives none. */
export function rowsFor(saved: SnapshotFile, deployment: { chainId: number; vault: string }): SnapshotRow[] {
  const same = saved.chainId === deployment.chainId && saved.vault.toLowerCase() === deployment.vault.toLowerCase();
  return same ? saved.rows : [];
}

export class Snapshots {
  rows: SnapshotRow[] = [];
  private config: Config;
  private client: PublicClient;
  private file: string;
  private pool: { manager: Address; slot: Hex } | undefined;

  constructor(config: Config, client: PublicClient) {
    this.config = config;
    this.client = client;
    this.file = join(dirname(config.dataFile), `snapshots-${config.chain.id}-${config.vault.toLowerCase()}.json`);
    this.load();
  }

  private load() {
    if (!existsSync(this.file)) return;
    const saved = parse(readFileSync(this.file, "utf8"));
    if (!saved) return log("snapshot file is unreadable; starting over");
    this.rows = rowsFor(saved, { chainId: this.config.chain.id, vault: this.config.vault });
    if (this.rows.length === 0 && saved.rows.length > 0) return log("snapshot file is for another deployment; starting over");
    log(`resumed ${this.rows.length} hourly snapshots from ${this.file}`);
  }

  private save(rows: SnapshotRow[]) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, serialize({ chainId: this.config.chain.id, vault: this.config.vault, rows }));
    renameSync(tmp, this.file); // a crash mid-write leaves the previous file intact
  }

  /** Reads every strategy, the oracle and the pool price at one block and appends the row. */
  async take(): Promise<void> {
    const { client } = this;
    const vault = this.config.vault;
    if (!this.pool) {
      const [key, manager] = await Promise.all([
        client.readContract({ address: vault, abi: vaultAbi, functionName: "poolKey" }),
        client.readContract({ address: vault, abi: vaultAbi, functionName: "POOL_MANAGER" }),
      ]);
      this.pool = { manager, slot: poolSlot(key) };
    }
    const block = await client.getBlock();
    const blockNumber = block.number;
    const [count, [oraclePriceX96], sqrtPriceX96] = await Promise.all([
      client.readContract({ address: vault, abi: vaultAbi, functionName: "strategyCount", blockNumber }),
      client.readContract({ address: vault, abi: vaultAbi, functionName: "oraclePrice", blockNumber }),
      readPoolSqrt(client, this.pool.manager, this.pool.slot, blockNumber),
    ]);
    const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
    const strategies = await Promise.all(
      ids.map((id) => client.readContract({ address: vault, abi: vaultAbi, functionName: "getStrategy", args: [id], blockNumber })),
    );
    const row = toRow(Number(block.timestamp), blockNumber, sqrtPriceX96, oraclePriceX96, ids.map((id, i) => [id, strategies[i]]));
    // Saved before it is kept: a failed save leaves no row in memory, so the retry cannot add the hour twice.
    this.save([...this.rows, row]);
    this.rows.push(row);
    log(`snapshot at block ${row.block}: ${row.strategies.length} strategies`);
  }

  private async attempt(): Promise<boolean> {
    try {
      await this.take();
      return true;
    } catch (e) {
      log(`snapshot failed: ${shortMessage(e)}`);
      return false;
    }
  }

  // Fires at `hour` (seconds). The next hour is counted from `hour` rather than the clock, so a timer that fires a
  // few milliseconds early cannot schedule the same hour twice; after a long sleep it skips to the next hour ahead.
  private schedule(hour: number) {
    setTimeout(async () => {
      if (!(await this.attempt())) {
        await new Promise((r) => setTimeout(r, RETRY_MS));
        await this.attempt();
      }
      this.schedule(nextHour(Math.max(hour, Date.now() / 1000)));
    }, Math.max(0, hour * 1000 - Date.now()));
  }

  /** Runs forever: one snapshot at every whole UTC hour from the next one on. */
  start() {
    const first = nextHour(Date.now() / 1000);
    log(`hourly snapshots on: first at ${new Date(first * 1000).toISOString()}`);
    this.schedule(first);
  }
}
