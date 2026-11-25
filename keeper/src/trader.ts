// Opt-in trader (--trade). Nobody else trades the testnet pool, so a strategy there would earn no fees and its band
// would rarely be tested. This replays the real mainnet swaps in data/univ3-usdc-weth-500-*.csv into Poolsmith's pool
// in order and at the same spacing in time as on mainnet, looping after the last (replay-feed.ts builds the schedule).
//
// Each side of a mainnet block keeps its direction and is scaled by our active liquidity over the mainnet pool's, so
// it moves our price as much as it moved mainnet's. Its price limit is our pool's price moved as far as that side
// moved mainnet's, within a 5% backstop around the oracle (trader-math.ts), as the backtest stops each swap at
// mainnet's post-swap price. A trade can leave the pool outside the vault's band, where forging and band moves revert
// until the aligner pulls it back to the band's edge; with --align in the same process the trader asks for that check
// as soon as each trade lands. Each swap goes through the PoolAligner and offers the strategies that are due to the
// autopilot, as the app's swaps do.
//
// Safety: it never runs without --trade; TRADE_MAX_ETH and TRADE_MAX_USDC cap one trade (no defaults); it sends from
// its own account, never the keeper's, one transaction at a time; a failed trade is logged and dropped, never resent,
// and a trade that comes due while an earlier one is still pending is dropped once it is more than one median gap
// late, so a slow send never turns into a late burst. It stops when its balances cannot cover the next trade.
//
// The cursor (keeper/data/trader-<chainId>-<vault>.json) holds the next trade, so a restart carries on from there,
// re-anchored to now, instead of sending the backlog. A dry run reads and simulates but writes no cursor.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWalletClient, erc20Abi, http, type Account, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import { MAX_ORACLE_AGE_E6, autopilotGasFor, spendable, sqrtFromPriceX96 } from "./align-math.ts";
import { log, readCaps, shortMessage, type Caps, type Config } from "./config.ts";
import { dueStrategies, setAsideSkipped, type SetAside } from "./due.ts";
import { dollars, poolIdOf, poolSlot, readPoolState, type PoolKey } from "./pool.ts";
import {
  type Cursor,
  type Side,
  type Trade,
  advance,
  blockClock,
  dueAt,
  groupByBlock,
  loadBlocks,
  loadSwaps,
  medianSpacing,
  reanchor,
  scale,
} from "./replay-feed.ts";
import { GAS_RESERVE_FACTOR, alignRequest, approveAligner, encodeAlign, gasCost, paidFor, poolSwap, sendAlign, simulateAlign } from "./send.ts";
import { BACKSTOP_E9, followLimit } from "./trader-math.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The swap files, one a week; each has its block,timestamp points beside it as `<file>.blocks.csv`. */
const SWAP_FILE = /^univ3-usdc-weth-500-[0-9-]+\.csv$/;
/** How long a simulation pinned to an approval's block waits for a lagging node, as in the aligner. */
const BEHIND_GIVE_UP_MS = 15_000;
/** How often the trader checks whether a new UTC day has begun, for the daily spend line. */
const DAY_CHECK_MS = 60_000;

type Saved = { chainId: number; vault: string; trades: number; cursor: Cursor };

/** Reads the caps; throws when one is missing or not a positive amount, so the trader never starts uncapped. */
export function readTradeSettings(env: NodeJS.ProcessEnv = process.env): Caps {
  return readCaps(env, "--trade", "TRADE", "the trader");
}

/** The replay schedule from every swap file in data/, oldest week first. */
function loadSchedule(): Trade[] {
  const dir = join(root, "data");
  const files = readdirSync(dir).filter((f) => SWAP_FILE.test(f)).sort().map((f) => join(dir, f));
  if (files.length === 0) return [];
  return groupByBlock(loadSwaps(files), blockClock(loadBlocks(files)));
}

const eth = (n: bigint) => `${Number(n) / 1e18} ETH`;
const usdc = (n: bigint) => `${Number(n) / 1e6} USDC`;
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** How the trader runs: its own account, whether it only simulates, its caps, and what to call after each trade. */
export type TraderOptions = {
  account: Account;
  /** Reads and simulates but sends nothing and writes no cursor. */
  dryRun: boolean;
  caps: Caps;
  /**
   * Called with the block of each trade's receipt (the aligner's `alignNow`), so the pool is pulled back without
   * waiting for the aligner's poll.
   */
  afterTrade?: (block: bigint) => void;
};

export function startTrader(config: Config, publicClient: PublicClient, { account, dryRun, caps, afterTrade }: TraderOptions) {
  const { chain, vault } = config;
  if (!config.aligner) throw new Error("--trade needs an aligner: set ALIGNER, or add poolAligner to the deployment file");
  const aligner: Address = config.aligner;
  const walletClient = createWalletClient({ chain, transport: http(config.rpc), account });

  const trades = loadSchedule();
  if (trades.length === 0) {
    log("trader not started: no trades to replay in data/univ3-usdc-weth-500-*.csv");
    return;
  }
  // Computed once: advance would otherwise recompute it over the whole schedule at every step.
  const gap = medianSpacing(trades);
  const cursorFile = join(dirname(config.dataFile), `trader-${chain.id}-${vault.toLowerCase()}.json`);

  let cursor = loadCursor();
  let stopped = false;
  const setAside: SetAside = new Map();
  let setup: { key: PoolKey; poolId: Hex; slot: Hex; manager: Address; usdc: Address } | undefined;

  // Spend since the last daily line.
  let spend = { sentEth: 0n, sentUsdc: 0n, gotEth: 0n, gotUsdc: 0n, gas: 0n, trades: 0 };
  let spendDay = utcDay(Date.now());
  // Sides that came due too late to send, logged as one line when the replay catches up.
  let dropped = 0;
  let droppedLate = 0;

  function loadCursor(): Cursor {
    const now = Date.now() / 1000;
    if (existsSync(cursorFile)) {
      const saved = JSON.parse(readFileSync(cursorFile, "utf8")) as Saved;
      if (saved.trades === trades.length && saved.cursor.index < trades.length) {
        log(`trader resumes at trade ${saved.cursor.index + 1} of ${trades.length} from ${cursorFile}`);
        return reanchor(saved.cursor, trades, now);
      }
      log(`trader cursor ${cursorFile} is for a different schedule; starting from the first trade`);
    }
    return reanchor({ index: 0, anchorWall: now, anchorData: trades[0].time }, trades, now);
  }

  function saveCursor() {
    if (dryRun) return;
    const saved: Saved = { chainId: chain.id, vault, trades: trades.length, cursor };
    mkdirSync(dirname(cursorFile), { recursive: true });
    const tmp = `${cursorFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(saved));
    renameSync(tmp, cursorFile); // a crash mid-write leaves the previous cursor intact
  }

  function logSpend(why: string) {
    const s = spend;
    log(`trader spend ${why}: ${s.trades} trades sent ${eth(s.sentEth)} and ${usdc(s.sentUsdc)}, received ${eth(s.gotEth)} and ${usdc(s.gotUsdc)}, paid ${eth(s.gas)} in gas`);
    spend = { sentEth: 0n, sentUsdc: 0n, gotEth: 0n, gotUsdc: 0n, gas: 0n, trades: 0 };
  }

  function flushDropped() {
    if (dropped === 0) return;
    log(`trader dropped ${dropped} trade side${dropped === 1 ? "" : "s"} that came due while a send was pending, up to ${Math.round(droppedLate)}s late (more than the ${gap.toFixed(1)}s median gap)`);
    dropped = 0;
    droppedLate = 0;
  }

  async function load() {
    if (setup) return setup;
    const [key, manager] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "poolKey" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "POOL_MANAGER" }),
    ]);
    setup = { key, poolId: poolIdOf(key), slot: poolSlot(key), manager, usdc: key.currency1 };
    return setup;
  }

  const countGas = (receipt: TransactionReceipt) => {
    spend.gas += paidFor(receipt);
  };

  // The trader is a dedicated account holding only trading funds, so it keeps one standing allowance to the aligner
  // equal to its USDC balance (the keeper, which holds other funds, resets its allowance after each trade).
  async function approveBalance(): Promise<bigint> {
    const s = await load();
    const balance = await publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
    const receipt = await approveAligner(publicClient, walletClient, chain, account, s.usdc, aligner, balance);
    countGas(receipt);
    log(`trader allowed the aligner to pull ${usdc(balance)}, its USDC balance, in ${receipt.transactionHash}`);
    return receipt.blockNumber;
  }

  /** One side of one mainnet block. Returns false when the trader must stop. */
  async function trade(t: Trade, sellEth: boolean, side: Side, n: number): Promise<boolean> {
    const s = await load();
    const label = `trade ${n} of ${trades.length} (mainnet block ${t.block}) ${sellEth ? "sell ETH" : "buy ETH"}`;
    const fmt = sellEth ? eth : usdc;
    const [[priceX96, age], pool] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "oraclePrice" }),
      readPoolState(publicClient, s.manager, s.slot),
    ]);
    const scaled = scale(side.amountIn, pool.liquidity, side.liquidity);
    const cap = sellEth ? caps.maxEth : caps.maxUsdc;
    const want = scaled < cap ? scaled : cap;
    if (want === 0n) {
      log(`${label}: ${fmt(side.amountIn)} on mainnet scales to nothing at our liquidity; skipped`);
      return true;
    }
    if (priceX96 === 0n || age > MAX_ORACLE_AGE_E6) {
      log(`${label}: oracle has no fresh price, so there is no backstop to limit the trade; skipped`);
      return true;
    }
    if (side.moveE9 === 0n) {
      log(`${label}: mainnet's price did not move on this side, so there is no move to follow; skipped`);
      return true;
    }
    const limit = followLimit(pool.sqrtX96, priceX96, side.moveE9, sellEth);
    if (limit === null) {
      log(`${label}: pool ${dollars(pool.sqrtX96)} is already at or past the ${Number(BACKSTOP_E9) / 10_000_000}% backstop on this side; skipped`);
      return true;
    }

    const block = await publicClient.getBlockNumber();
    const due = await dueStrategies(publicClient, vault, setAside, block, "trading");
    // Always the autopilot's explicit limit: an estimate would land on the hook's skip path, and with nothing offered
    // the limit only caps the swap, since gas is paid on what is used.
    const gas = autopilotGasFor(due.length);
    const request = (amount: bigint) => alignRequest(aligner, account, { key: s.key, zeroForOne: sellEth, amount, limit, due }, gas);

    const ethBalance = await publicClient.getBalance({ address: account.address });
    const usdcBalance = sellEth
      ? 0n
      : await publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
    const reserve = (await gasCost(publicClient, chain, account, aligner, gas, encodeAlign(request(want)), sellEth ? want : 0n)) * GAS_RESERVE_FACTOR;
    const amountIn = sellEth ? spendable(want, ethBalance, reserve) : spendable(want, usdcBalance, 0n);
    if (amountIn < want || ethBalance < reserve) {
      const holds = sellEth ? eth(ethBalance) : `${usdc(usdcBalance)} and ${eth(ethBalance)}`;
      const needs = sellEth ? `${eth(want)} plus ${eth(reserve)} for gas` : `${usdc(want)} plus ${eth(reserve)} for gas`;
      if (dryRun) {
        log(`${label}: dry run, would stop here: the trader holds ${holds} and the trade needs ${needs}`);
        return true;
      }
      log(`trader stopping: it holds ${holds} and trade ${n} needs ${needs}; fund ${account.address} and restart`);
      return false;
    }

    const scaling = `mainnet ${fmt(side.amountIn)} scaled by liquidity ${pool.liquidity} / ${side.liquidity}`;
    const offered = due.length > 0 ? `, offering strategies ${due.join(" and ")} to the autopilot` : "";
    const plan = `${fmt(amountIn)} (${scaling}), limit ${dollars(limit)} (mainnet moved ${Number(side.moveE9) / 100_000} bps; pool ${dollars(pool.sqrtX96)}, oracle ${dollars(sqrtFromPriceX96(priceX96))})${offered}`;

    let approvedAt: bigint | undefined;
    if (!sellEth) {
      const allowance = await publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, aligner] });
      if (allowance < amountIn) {
        if (dryRun) {
          log(`${label}: dry run, would top up the USDC allowance to the aligner and send ${plan}`);
          return true;
        }
        approvedAt = await approveBalance();
      }
    }

    const { result, gas: settled } = await simulateAlign(publicClient, chain, request(amountIn), approvedAt, dryRun, BEHIND_GIVE_UP_MS);
    if (dryRun) {
      log(`${label}: dry run, would send ${plan}; simulated spend ${fmt(result[0])} for ${sellEth ? usdc(result[1]) : eth(result[1])}`);
      return true;
    }
    const receipt = await sendAlign(publicClient, walletClient, chain, request(amountIn), settled);
    countGas(receipt);
    if (receipt.status !== "success") throw new Error(`trade ${receipt.transactionHash} reverted`);
    afterTrade?.(receipt.blockNumber);
    spend.trades += 1;
    const ev = poolSwap(receipt, s.manager, s.poolId);
    let swapped = `offered ${plan}`;
    if (ev) {
      // The Swap event is from the sender's side: negative is what it paid in. With the autopilot the sender's output
      // also includes a reward, which the event does not show.
      if (sellEth) {
        spend.sentEth += -ev.amount0;
        spend.gotUsdc += ev.amount1;
        swapped = `sold ${eth(-ev.amount0)} for ${usdc(ev.amount1)}`;
      } else {
        spend.sentUsdc += -ev.amount1;
        spend.gotEth += ev.amount0;
        swapped = `sold ${usdc(-ev.amount1)} for ${eth(ev.amount0)}`;
      }
      swapped += `, pool ${dollars(pool.sqrtX96)} -> ${dollars(ev.sqrtPriceX96)}`;
    }
    await setAsideSkipped(publicClient, vault, setAside, receipt.blockNumber, due, receipt.blockNumber);
    log(`${label}: sent in ${receipt.transactionHash}: ${swapped} (${plan})`);
    return true;
  }

  function stop(why: string) {
    stopped = true;
    clearInterval(dayTimer);
    flushDropped();
    logSpend(`until it stopped (${why})`);
  }

  async function run() {
    if (!dryRun) {
      try {
        const s = await load();
        const [balance, allowance] = await Promise.all([
          publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
          publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, aligner] }),
        ]);
        if (allowance < balance) await approveBalance();
      } catch (e) {
        log(`trader could not set its USDC allowance to the aligner (${shortMessage(e)}); the first USDC trade retries it`);
      }
    }
    while (!stopped) {
      const t = trades[cursor.index];
      const n = cursor.index + 1;
      const due = dueAt(t, cursor);
      const wait = due * 1000 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      // Moved past before sending, so a crash mid-send never sends this trade again on restart.
      cursor = advance(cursor, trades, gap);
      saveCursor();
      for (const sellEth of [true, false]) {
        const side = sellEth ? t.sellEth : t.buyEth;
        if (!side) continue;
        const late = Date.now() / 1000 - due;
        if (late > gap) {
          dropped += 1;
          droppedLate = Math.max(droppedLate, late);
          continue;
        }
        flushDropped();
        try {
          if (!(await trade(t, sellEth, side, n))) return stop("its balances cannot cover the next trade");
        } catch (e) {
          // shortMessage, not message: viem's full message includes the request URL, which can carry an API key.
          log(`trade ${n} of ${trades.length} (mainnet block ${t.block}) ${sellEth ? "sell ETH" : "buy ETH"} failed: ${shortMessage(e)}; dropped, not resent`);
        }
      }
    }
  }

  const dayTimer = setInterval(() => {
    const today = utcDay(Date.now());
    if (today === spendDay) return;
    logSpend(`on ${spendDay} (UTC)`);
    spendDay = today;
  }, DAY_CHECK_MS);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (!stopped) stop(`${signal}`);
      process.kill(process.pid, signal);
    });
  }

  const first = trades[cursor.index];
  log(
    `trader ${account.address} on: replaying ${trades.length} mainnet trades from block ${first.block} (trade ${cursor.index + 1}), median gap ${gap.toFixed(1)}s, ` +
      `at most ${eth(caps.maxEth)} or ${usdc(caps.maxUsdc)} a trade, through PoolAligner ${aligner}${dryRun ? " (dry run, sends nothing)" : ""}`,
  );
  void run().catch((e) => {
    log(`trader stopped on an unexpected error: ${shortMessage(e)}`);
    if (!stopped) stop("an unexpected error");
  });
}
