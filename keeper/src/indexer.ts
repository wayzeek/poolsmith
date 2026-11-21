// Copies every log the vault emits into a JSON file, in windows the public RPC accepts, then follows the head.
// The file holds the raw logs (topics and data), so the app decodes them exactly as it would logs from the RPC.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { PublicClient } from "viem";
import { MAX_LOG_RANGE, log, type Config } from "./config.ts";

export type StoredLog = {
  blockNumber: number;
  logIndex: number;
  transactionHash: string;
  address: string;
  topics: string[];
  data: string;
};

type Saved = { chainId: number; vault: string; startBlock: number; scannedTo: number; logs: StoredLog[] };

/** Blocks re-read behind the head on every pass, so a short reorg is overwritten rather than kept. */
const REORG_DEPTH = 10n;
/** Windows fetched at once while catching up. */
const PARALLEL = 6;

export class Indexer {
  logs: StoredLog[] = [];
  /** Highest block fully read; the logs are complete up to and including it. */
  scannedTo = -1n;
  private running = false;

  constructor(private config: Config, private client: PublicClient) {
    this.load();
  }

  private load() {
    if (!existsSync(this.config.dataFile)) return;
    let saved: Saved;
    try {
      saved = JSON.parse(readFileSync(this.config.dataFile, "utf8"));
    } catch {
      return log("index file is unreadable; starting over");
    }
    const same =
      saved.chainId === this.config.chain.id &&
      saved.vault.toLowerCase() === this.config.vault.toLowerCase() &&
      saved.startBlock === Number(this.config.startBlock);
    if (!same || !Array.isArray(saved.logs)) return log("index file is for another deployment; starting over");
    this.logs = saved.logs;
    this.scannedTo = BigInt(saved.scannedTo);
    log(`resumed from ${this.config.dataFile}: ${this.logs.length} logs up to block ${this.scannedTo}`);
  }

  private save() {
    const saved: Saved = {
      chainId: this.config.chain.id,
      vault: this.config.vault,
      startBlock: Number(this.config.startBlock),
      scannedTo: Number(this.scannedTo),
      logs: this.logs,
    };
    mkdirSync(dirname(this.config.dataFile), { recursive: true });
    const tmp = `${this.config.dataFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(saved));
    renameSync(tmp, this.config.dataFile); // a crash mid-write leaves the previous file intact
  }

  /** Reads from the last scanned block (less the reorg margin) to the head. */
  async sync(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const head = await this.client.getBlockNumber();
      let from = this.scannedTo < 0n ? this.config.startBlock : this.scannedTo - REORG_DEPTH + 1n;
      if (from < this.config.startBlock) from = this.config.startBlock;
      if (from > head) return;

      const windows: [bigint, bigint][] = [];
      for (let a = from; a <= head; a += MAX_LOG_RANGE) {
        const b = a + MAX_LOG_RANGE - 1n;
        windows.push([a, b > head ? head : b]);
      }
      const catchingUp = windows.length > PARALLEL;
      if (catchingUp) log(`catching up: ${windows.length} windows from block ${from} to ${head}`);

      for (let i = 0; i < windows.length; i += PARALLEL) {
        const batch = windows.slice(i, i + PARALLEL);
        const results = await Promise.all(batch.map(([a, b]) => this.fetchWindow(a, b)));
        const batchFrom = batch[0][0];
        const batchTo = batch[batch.length - 1][1];
        // Replace everything the batch covers, so a re-read overwrites rather than duplicates.
        this.logs = this.logs.filter((l) => l.blockNumber < Number(batchFrom) || l.blockNumber > Number(batchTo));
        for (const r of results) this.logs.push(...r);
        this.logs.sort((x, y) => x.blockNumber - y.blockNumber || x.logIndex - y.logIndex);
        this.scannedTo = batchTo;
        this.save();
        if (catchingUp) log(`indexed to block ${batchTo} of ${head} (${this.logs.length} logs)`);
      }
    } finally {
      this.running = false;
    }
  }

  private async fetchWindow(fromBlock: bigint, toBlock: bigint): Promise<StoredLog[]> {
    for (let attempt = 0; ; attempt++) {
      try {
        const logs = await this.client.getLogs({ address: this.config.vault, fromBlock, toBlock });
        return logs.map((l) => ({
          blockNumber: Number(l.blockNumber),
          logIndex: l.logIndex ?? 0,
          transactionHash: l.transactionHash ?? "",
          address: l.address,
          topics: [...l.topics],
          data: l.data,
        }));
      } catch (error) {
        if (attempt >= 4) throw error;
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); // rate limits and blips on the public RPC
      }
    }
  }

  /** Runs forever: one pass now, then one every `pollMs`. Errors are logged and retried on the next pass. */
  start() {
    const pass = () =>
      this.sync().catch((e) => log(`index pass failed: ${(e as { shortMessage?: string }).shortMessage ?? (e instanceof Error ? e.name : "unknown")}`));
    void pass().then(() => setInterval(pass, this.config.pollMs));
  }
}
