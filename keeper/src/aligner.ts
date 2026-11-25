// Opt-in pool aligner (--align). On Unichain Sepolia no arbitrageur watches the pool, so every Chainlink update leaves
// it off the oracle, and while it sits outside the vault's band, forge and poke revert with PriceOutsideBand. This
// trades the pool back to the edge of the band on the side it left, as the backtest's arbitrageur does, from the
// keeper's own account through the deployed PoolAligner, which stops at the limit price it is given and so never
// overshoots.
//
// It checks on new blocks at most once every POLL_MS (4 seconds by default), and `alignNow` asks for one check at
// once, which the trader calls after each trade when both run in one process.
//
// Safety: it never runs without --align; ALIGN_MAX_ETH and ALIGN_MAX_USDC cap what one trade may spend (no defaults:
// the operator chooses how much of the account to put at risk); one transaction at a time; failures back off.
//
// Each trade also offers up to two strategies that are due to the hook's autopilot, so the swap that brings the pool
// back into the band re-centres them too and the keeper is paid back their gas. That needs an explicit gas limit
// (AutopilotLib.gasFor): an estimate would land on the hook's skip path.
//
// The outside pool the zapper swaps through is aligned too, after the Poolsmith pool in the same round: a plain pool
// with no strategies, so it trades through PoolAligner.align under the same caps and offers nothing to an autopilot.
//
// Env: ALIGN_MAX_ETH (decimal ETH), ALIGN_MAX_USDC (decimal USDC), ALIGNER (PoolAligner address; default the
// deployment file's poolAligner).
import { createWalletClient, erc20Abi, http, type Account, type Address, type Hex, type PublicClient } from "viem";
import { hookAbi, vaultAbi, zapperAbi } from "@poolsmith/abi";
import { MAX_ORACLE_AGE_E6, alignPlan, autopilotGasFor, backoffMs, outsidePlan, spendable } from "./align-math.ts";
import { log, readCaps, shortMessage, type Caps, type Config } from "./config.ts";
import { dueStrategies, setAsideSkipped, type SetAside } from "./due.ts";
import { dollars, poolIdOf, poolSlot, readPoolSqrt, type PoolKey } from "./pool.ts";
import {
  GAS_RESERVE_FACTOR,
  alignRequest,
  approveAligner,
  encodeAlign,
  estimateAlignGas,
  gasCost,
  plainAlignRequest,
  poolSwap,
  sendAlign,
  simulateAlign,
} from "./send.ts";

/** First wait after a failed alignment, and the longest. */
const BACKOFF_BASE_MS = 15_000;
const BACKOFF_MAX_MS = 5 * 60_000;

export type AlignSettings = Caps;

/** Reads the caps; throws when one is missing or not a positive amount, so the aligner never starts uncapped. */
export function readAlignSettings(env: NodeJS.ProcessEnv = process.env): AlignSettings {
  return readCaps(env, "--align", "ALIGN", "the aligner");
}

/**
 * `dryRun` simulates and reports but sends nothing. Returns `alignNow`, which runs one check at once (outside the
 * poll's spacing, inside its backoff), or straight after the check in flight when there is one.
 */
export function startAligner(
  config: Config,
  publicClient: PublicClient,
  account: Account,
  dryRun: boolean,
  settings: AlignSettings,
): { alignNow: (block: bigint) => void } {
  const { chain, vault } = config;
  if (!config.aligner) throw new Error("--align needs an aligner: set ALIGNER, or add poolAligner to the deployment file");
  const aligner: Address = config.aligner;
  const walletClient = createWalletClient({ chain, transport: http(config.rpc), account });

  let busy = false;
  let failures = 0;
  let nextTryAt = 0;
  let lastCheckAt = 0;
  // A block an `alignNow` asked about while a check was in flight; checked once that check ends.
  let asked: bigint | undefined;
  // The last waiting reason said for each pool (keyed by its log label), so one pool's silence does not repeat the other's.
  const lastNotes = new Map<string, string>();
  let setup: { key: PoolKey; poolId: Hex; slot: Hex; manager: Address; hook: Address } | undefined;
  // The outside pool, read once from the zapper: undefined until read, null when it could not be (then it is skipped).
  let outside: PoolTarget | null | undefined;
  let outsideFailures = 0;
  let outsideNextTryAt = 0;

  // Says a waiting reason once per change rather than every poll.
  function noteFor(label: string, message: string) {
    if (message === (lastNotes.get(label) ?? "")) return;
    lastNotes.set(label, message);
    log(message);
  }

  async function load() {
    if (setup) return setup;
    const [key, manager, hook] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "poolKey" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "POOL_MANAGER" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "HOOK" }),
    ]);
    setup = { key, poolId: poolIdOf(key), slot: poolSlot(key), manager, hook };
    return setup;
  }

  // The outside pool's key from the zapper, read once. A deployment without a zapper, or a failed read, is said once and
  // the aligner runs on without the outside pass.
  async function loadOutside(): Promise<PoolTarget | null> {
    if (outside !== undefined) return outside;
    try {
      if (!config.zapper) throw new Error("no zapper in the deployment file");
      const key = await publicClient.readContract({ address: config.zapper, abi: zapperAbi, functionName: "outsideKey" });
      outside = { key, poolId: poolIdOf(key), slot: poolSlot(key) };
    } catch (e) {
      outside = null;
      log(`could not read the outside pool from the zapper (${shortMessage(e)}); aligning the Poolsmith pool only`);
    }
    return outside;
  }

  // Strategy ids offered once and still due afterwards, so the vault skipped them (the rebalance failed or could not
  // pay): left out for a while (due.ts), so the keeper stops paying their gas and the next due strategies get their
  // turn.
  const setAside: SetAside = new Map();

  type Plan = ReturnType<typeof alignPlan>;
  /** A pool to align: its key, id and PoolManager storage slot. */
  type PoolTarget = { key: PoolKey; poolId: Hex; slot: Hex };

  // One round: the Poolsmith pool first, so its failure backs the whole loop off as before, then the outside pool, whose
  // own failure is logged and backed off separately and never stops the loop.
  async function check(block: bigint) {
    const s = await load();
    const fees = await publicClient.readContract({ address: s.hook, abi: hookAbi, functionName: "getFee" });
    await alignPool(block, s, {
      label: "",
      plan: (sqrt, price) => alignPlan(sqrt, price, { sell: BigInt(fees[0]), buy: BigInt(fees[1]) }),
      offer: true,
    });

    const target = await loadOutside();
    if (!target || Date.now() < outsideNextTryAt) return;
    try {
      await alignPool(block, { ...target, manager: s.manager }, {
        label: "outside pool: ",
        plan: (sqrt, price) => outsidePlan(sqrt, price, BigInt(target.key.fee)),
        offer: false,
      });
      outsideFailures = 0;
    } catch (error) {
      outsideFailures += 1;
      const wait = backoffMs(outsideFailures, BACKOFF_BASE_MS, BACKOFF_MAX_MS);
      outsideNextTryAt = Date.now() + wait;
      log(`block ${block}: outside pool alignment failed: ${shortMessage(error)}; retrying in ${wait / 1000}s`);
    }
  }

  /**
   * One pool's alignment. `plan` says which way and how far from the pool's sqrt price and the oracle price; `offer`
   * says whether the swap carries due strategies to the hook's autopilot (the Poolsmith pool) or is a plain align
   * (the outside pool). `label` prefixes the log lines of a pool other than the Poolsmith one.
   */
  async function alignPool(
    block: bigint,
    s: PoolTarget & { manager: Address },
    { label, plan: planFor, offer }: { label: string; plan: (sqrt: bigint, priceX96: bigint) => Plan; offer: boolean },
  ) {
    const note = (message: string) => noteFor(label, message);
    const poolSqrt = () => readPoolSqrt(publicClient, s.manager, s.slot);
    const usdc = s.key.currency1;
    const [[priceX96, age], sqrtBefore] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "oraclePrice" }),
      poolSqrt(),
    ]);
    if (priceX96 === 0n || age > MAX_ORACLE_AGE_E6) return note(`block ${block}: ${label}oracle has no fresh price, not aligning`);
    const plan = planFor(sqrtBefore, priceX96);
    if (!plan) {
      lastNotes.set(label, "");
      return;
    }
    const { zeroForOne, limitSqrtX96 } = plan;

    const cap = zeroForOne ? settings.maxEth : settings.maxUsdc;
    const ethBalance = await publicClient.getBalance({ address: account.address });
    const balance = zeroForOne
      ? ethBalance
      : await publicClient.readContract({ address: usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
    let maxIn = spendable(cap, balance, 0n);
    if (maxIn === 0n) return note(`block ${block}: ${label}pool is off the oracle but the keeper holds no ${zeroForOne ? "ETH" : "USDC"} to sell`);

    const due = offer ? await dueStrategies(publicClient, vault, setAside, block) : [];
    // With strategies to offer, the gas limit is the autopilot's own; without, the node's estimate is fine.
    const autopilotGas = due.length > 0 ? autopilotGasFor(due.length) : undefined;
    const call = (amount: bigint) => {
      const args = { key: s.key, zeroForOne, amount, limit: limitSqrtX96 };
      return offer ? alignRequest(aligner, account, { ...args, due }, autopilotGas) : plainAlignRequest(aligner, account, args);
    };

    if (zeroForOne) {
      // A node may refuse an estimate whose value exceeds the balance, so estimate with at most half of it.
      const probe = maxIn < balance / 2n ? maxIn : balance / 2n;
      const gas = autopilotGas ?? (await estimateAlignGas(publicClient, call(probe)));
      const data = encodeAlign(call(maxIn));
      const reserve = (await gasCost(publicClient, chain, account, aligner, gas, data, maxIn)) * GAS_RESERVE_FACTOR;
      maxIn = spendable(cap, balance, reserve);
      if (maxIn === 0n) return note(`block ${block}: ${label}pool is off the oracle but the keeper's ETH does not cover the gas`);
    }

    const sell = zeroForOne ? "ETH" : "USDC";
    const fmt = (n: bigint) => (zeroForOne ? `${Number(n) / 1e18} ETH` : `${Number(n) / 1e6} USDC`);
    note("");

    // Selling USDC needs the aligner to be allowed to pull it, for this trade only.
    const setAllowance = async (amount: bigint): Promise<bigint> =>
      (await approveAligner(publicClient, walletClient, chain, account, usdc, aligner, amount)).blockNumber;
    // Set whenever an allowance may be standing, including one an earlier failed reset left behind.
    let resetAllowance = false;
    // The block the approval landed in: the simulation reads at it or later, so a node that has not seen the approval
    // fails with a missing block (and the trade is retried) instead of with a missing allowance.
    let approvedAt: bigint | undefined;
    const allowance = zeroForOne
      ? 0n
      : await publicClient.readContract({ address: usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, aligner] });
    if (!zeroForOne && allowance < maxIn && dryRun) {
      log(`block ${block}: ${label}dry run, pool ${dollars(sqrtBefore)} vs band edge ${dollars(limitSqrtX96)}: would approve and sell up to ${fmt(maxIn)}`);
      return;
    }

    try {
      if (!zeroForOne) {
        resetAllowance = allowance > 0n;
        if (allowance < maxIn) {
          // Marked before the approval, so a receipt timeout or a reverted approval still resets the allowance below.
          resetAllowance = true;
          approvedAt = await setAllowance(maxIn);
        }
      }
      const { result, gas } = await simulateAlign(publicClient, chain, call(maxIn), approvedAt, dryRun, BACKOFF_BASE_MS);
      if (dryRun) {
        log(`block ${block}: ${label}dry run, pool ${dollars(sqrtBefore)} vs band edge ${dollars(limitSqrtX96)}: would sell up to ${fmt(maxIn)}, simulated spend ${fmt(result[0])} for ${zeroForOne ? `${Number(result[1]) / 1e6} USDC` : `${Number(result[1]) / 1e18} ETH`}`);
        return;
      }
      const receipt = await sendAlign(publicClient, walletClient, chain, call(maxIn), gas);
      const hash = receipt.transactionHash;
      if (receipt.status !== "success") throw new Error(`alignment ${hash} reverted`);
      let swapped = "";
      let after = await poolSqrt();
      const ev = poolSwap(receipt, s.manager, s.poolId);
      if (ev) {
        const [inAmt, outAmt] = zeroForOne ? [-ev.amount0, ev.amount1] : [-ev.amount1, ev.amount0];
        // With autopilot the output includes the reward, which the PoolManager's Swap event does not show.
        swapped = `sold ${fmt(inAmt)}, got ${zeroForOne ? `${Number(outAmt) / 1e6} USDC` : `${Number(outAmt) / 1e18} ETH`}`;
        after = ev.sqrtPriceX96;
      }
      await setAsideSkipped(publicClient, vault, setAside, block, due, receipt.blockNumber);
      const offered = due.length > 0 ? `, offered strategies ${due.join(" and ")} to the autopilot` : "";
      log(`block ${block}: ${label}aligned in ${hash}: pool ${dollars(sqrtBefore)} -> ${dollars(after)} (band edge ${dollars(limitSqrtX96)}), ${swapped || `offered up to ${fmt(maxIn)} of ${sell}`}${offered}`);
    } finally {
      // The allowance was for this trade only; none is left standing.
      if (resetAllowance && !dryRun) {
        try {
          await setAllowance(0n);
        } catch (e) {
          log(`block ${block}: could not reset the USDC allowance to the aligner: ${shortMessage(e)}; the next USDC trade retries it`);
        }
      }
    }
  }

  // `prompt` skips the poll's spacing for one check that alignNow asked for; the backoff after a failure still holds.
  async function tick(block: bigint, prompt = false) {
    const now = Date.now();
    if (busy) {
      if (prompt) asked = block;
      return;
    }
    // A prompt that arrives during a failure backoff is dropped, not queued: the next block-driven tick after the
    // backoff picks the work up.
    if (now < nextTryAt || (!prompt && now - lastCheckAt < config.pollMs)) return;
    busy = true;
    lastCheckAt = now;
    try {
      await check(block);
      failures = 0;
    } catch (error) {
      failures += 1;
      const wait = backoffMs(failures, BACKOFF_BASE_MS, BACKOFF_MAX_MS);
      nextTryAt = Date.now() + wait;
      // shortMessage, not message: viem's full message includes the request URL, which can carry an API key.
      log(`block ${block}: alignment failed: ${shortMessage(error)}; retrying in ${wait / 1000}s`);
    } finally {
      busy = false;
      if (asked !== undefined) {
        const next = asked;
        asked = undefined;
        void tick(next, true);
      }
    }
  }

  log(`aligner on: PoolAligner ${aligner}, at most ${Number(settings.maxEth) / 1e18} ETH or ${Number(settings.maxUsdc) / 1e6} USDC a trade${dryRun ? " (dry run, sends nothing)" : ""}`);
  publicClient.watchBlockNumber({ onBlockNumber: (block) => tick(block), emitOnBegin: true });
  return { alignNow: (block) => void tick(block, true) };
}
