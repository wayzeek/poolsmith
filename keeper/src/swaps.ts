// Indexes every swap on Poolsmith's pool from the PoolManager's Swap events, in windows the public RPC accepts, into a
// JSON file next to the vault's logs, then follows the head. Resumable: a restart continues from the last saved block.
// It also records a block time at the end of each batch, so any block's time can be read by interpolation without
// fetching every block.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { encodeAbiParameters, keccak256, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import { MAX_LOG_RANGE, log, shortMessage, type Config } from "./config.ts";
import type { StoredSwap } from "./activity.ts";

const SWAP = parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)");

type Saved = { chainId: number; vault: string; poolId: string; startBlock: number; scannedTo: number; anchors: [number, number][]; swaps: StoredSwap[] };

/** Blocks re-read behind the head on every pass, so a short reorg is overwritten rather than kept. */
const REORG_DEPTH = 10n;
/** Windows fetched at once while catching up; the vault indexer uses the same. */
const PARALLEL = 6;
/** While following the head, the file is written at most this often unless a swap was added. */
const SAVE_EVERY_MS = 60_000;
/** Transactions looked up per pass to find the account behind each swap, so a backfill never floods the RPC. */
const RESOLVE_PER_PASS = 120;

export class SwapIndexer {
  swaps: StoredSwap[] = [];
  /** [block, unix seconds] pairs in block order, one per saved batch. */
  anchors: [number, number][] = [];
  scannedTo = -1n;
  poolId: Hex | null = null;
  /** How many swaps have their account resolved; part of the server's cache key. */
  resolved = 0;
  private running = false;
  private savedAt = 0;

  constructor(private config: Config, private client: PublicClient) {
    this.load();
  }

  private load() {
    if (!existsSync(this.config.swapsFile)) return;
    let saved: Saved;
    try {
      saved = JSON.parse(readFileSync(this.config.swapsFile, "utf8"));
    } catch {
      return log("swaps file is unreadable; starting over");
    }
    const same = saved.chainId === this.config.chain.id && saved.vault.toLowerCase() === this.config.vault.toLowerCase() && saved.startBlock === Number(this.config.startBlock);
    if (!same || !Array.isArray(saved.swaps)) return log("swaps file is for another deployment; starting over");
    this.swaps = saved.swaps;
    this.anchors = saved.anchors ?? [];
    this.poolId = saved.poolId as Hex;
    this.scannedTo = BigInt(saved.scannedTo);
    this.resolved = this.swaps.filter((x) => x.from).length;
    log(`resumed swaps from ${this.config.swapsFile}: ${this.swaps.length} swaps up to block ${this.scannedTo}`);
  }

  private save() {
    const saved: Saved = {
      chainId: this.config.chain.id,
      vault: this.config.vault,
      poolId: this.poolId ?? "",
      startBlock: Number(this.config.startBlock),
      scannedTo: Number(this.scannedTo),
      anchors: this.anchors,
      swaps: this.swaps,
    };
    mkdirSync(dirname(this.config.swapsFile), { recursive: true });
    const tmp = `${this.config.swapsFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(saved));
    renameSync(tmp, this.config.swapsFile); // a crash mid-write leaves the previous file intact
    this.savedAt = Date.now();
  }

  /**
   * Fills in the account behind swaps that lack it, from each transaction's sender, a bounded number per pass. A
   * transaction never changes, so each is looked up once and the answer is kept in the file. Returns whether any changed.
   */
  private async resolveAccounts(): Promise<boolean> {
    const missing = [...new Set(this.swaps.filter((x) => !x.from).map((x) => x.transactionHash))].slice(-RESOLVE_PER_PASS);
    if (missing.length === 0) return false;
    const found = new Map<string, string>();
    for (let i = 0; i < missing.length; i += PARALLEL) {
      const part = await Promise.all(
        missing.slice(i, i + PARALLEL).map((hash) =>
          this.client.getTransaction({ hash: hash as Hex }).then((t) => [hash, t.from] as const).catch(() => null),
        ),
      );
      for (const p of part) if (p) found.set(p[0], p[1]);
    }
    for (const x of this.swaps) if (!x.from && found.has(x.transactionHash)) x.from = found.get(x.transactionHash);
    this.resolved = this.swaps.filter((x) => x.from).length;
    return found.size > 0;
  }

  /** The pool's id, from the vault's pool key, read once. */
  private async pool(): Promise<Hex> {
    if (this.poolId) return this.poolId;
    const key = (await this.client.readContract({ address: this.config.vault, abi: vaultAbi, functionName: "poolKey" })) as {
      currency0: Address;
      currency1: Address;
      fee: number;
      tickSpacing: number;
      hooks: Address;
    };
    this.poolId = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    return this.poolId;
  }

  private async anchor(block: bigint) {
    const b = await this.client.getBlock({ blockNumber: block });
    const at: [number, number] = [Number(block), Number(b.timestamp)];
    this.anchors = this.anchors.filter(([n]) => n !== at[0]);
    // Anchors at least a log window apart are enough to place blocks in time: a newer one closer than that to the last
    // replaces it, so following the head every few seconds does not grow the file.
    const last = this.anchors[this.anchors.length - 1];
    const prev = this.anchors[this.anchors.length - 2];
    if (last && prev && at[0] > last[0] && last[0] - prev[0] < Number(MAX_LOG_RANGE)) this.anchors.pop();
    this.anchors.push(at);
    this.anchors.sort((x, y) => x[0] - y[0]);
  }

  async sync(): Promise<void> {
    if (this.running || !this.config.poolManager) return;
    this.running = true;
    try {
      const id = await this.pool();
      const head = await this.client.getBlockNumber();
      // Nothing new on chain: only finish resolving accounts, and write only if that changed something.
      if (head === this.scannedTo) {
        if (await this.resolveAccounts()) this.save();
        return;
      }
      let from = this.scannedTo < 0n ? this.config.startBlock : this.scannedTo - REORG_DEPTH + 1n;
      if (from < this.config.startBlock) from = this.config.startBlock;
      if (from > head) return;
      if (this.anchors.length === 0) await this.anchor(this.config.startBlock);

      const windows: [bigint, bigint][] = [];
      for (let a = from; a <= head; a += MAX_LOG_RANGE) {
        const b = a + MAX_LOG_RANGE - 1n;
        windows.push([a, b > head ? head : b]);
      }
      const catchingUp = windows.length > PARALLEL;
      if (catchingUp) log(`swaps catching up: ${windows.length} windows from block ${from} to ${head}`);
      for (let i = 0; i < windows.length; i += PARALLEL) {
        const batch = windows.slice(i, i + PARALLEL);
        const results = await Promise.all(batch.map(([a, b]) => this.fetchWindow(id, a, b)));
        const batchFrom = Number(batch[0][0]);
        const batchTo = batch[batch.length - 1][1];
        const before = this.swaps.length;
        // Keep the accounts already resolved for swaps the re-read returns again.
        const known = new Map(this.swaps.filter((s) => s.from).map((s) => [`${s.blockNumber}:${s.logIndex}`, s.from!]));
        this.swaps = this.swaps.filter((s) => s.blockNumber < batchFrom || s.blockNumber > Number(batchTo));
        for (const r of results) for (const s of r) this.swaps.push({ ...s, from: known.get(`${s.blockNumber}:${s.logIndex}`) });
        this.swaps.sort((x, y) => x.blockNumber - y.blockNumber || x.logIndex - y.logIndex);
        this.scannedTo = batchTo;
        const added = this.swaps.length !== before;
        // Catching up, or a swap came in, or a minute has passed: take a block time and write the file.
        if (catchingUp || added || Date.now() - this.savedAt >= SAVE_EVERY_MS) {
          await this.anchor(batchTo);
          this.save();
        }
        if (catchingUp && (i / PARALLEL) % 10 === 0) log(`swaps indexed to block ${batchTo} of ${head} (${this.swaps.length} swaps)`);
      }
      if (await this.resolveAccounts()) this.save();
    } finally {
      this.running = false;
    }
  }

  private async fetchWindow(id: Hex, fromBlock: bigint, toBlock: bigint): Promise<StoredSwap[]> {
    for (let attempt = 0; ; attempt++) {
      try {
        const logs = await this.client.getLogs({ address: this.config.poolManager!, event: SWAP, args: { id }, fromBlock, toBlock });
        return logs.map((l) => ({
          blockNumber: Number(l.blockNumber),
          logIndex: l.logIndex ?? 0,
          transactionHash: l.transactionHash ?? "",
          sender: l.args.sender!,
          amount0: String(l.args.amount0),
          amount1: String(l.args.amount1),
          sqrtPriceX96: String(l.args.sqrtPriceX96),
          fee: Number(l.args.fee),
        }));
      } catch (error) {
        if (attempt >= 5) throw error;
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); // rate limits and blips on the public RPC
      }
    }
  }

  start() {
    if (!this.config.poolManager) return log("no PoolManager address (POOL_MANAGER or the deployment file): pool activity is off");
    const pass = () => this.sync().catch((e) => log(`swap index pass failed: ${shortMessage(e)}`));
    void pass().then(() => setInterval(pass, this.config.pollMs));
  }
}
