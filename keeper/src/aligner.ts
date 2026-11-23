// Opt-in pool aligner (--align). On Unichain Sepolia no arbitrageur watches the pool, so every Chainlink update leaves
// it off the oracle, and while it sits outside the vault's band, forge and poke revert with PriceOutsideBand. This
// trades the pool back to the oracle price from the keeper's own account through the deployed PoolAligner, which
// stops at the limit price it is given and so never overshoots.
//
// Safety: it never runs without --align; ALIGN_MAX_ETH and ALIGN_MAX_USDC cap what one trade may spend (no defaults:
// the operator chooses how much of the account to put at risk); one transaction at a time; failures back off.
//
// Each trade also offers up to two strategies that are due to the hook's autopilot, so the swap that brings the pool
// back to the oracle re-centres them too and the keeper is paid back their gas. That needs an explicit gas limit
// (AutopilotLib.gasFor): an estimate would land on the hook's skip path.
//
// Env: ALIGN_MAX_ETH (decimal ETH), ALIGN_MAX_USDC (decimal USDC), ALIGNER (PoolAligner address; default the
// deployment file's poolAligner).
import {
  BaseError,
  ResourceNotFoundRpcError,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  http,
  keccak256,
  parseAbi,
  parseEther,
  parseUnits,
  type Account,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { unichainSepolia } from "viem/chains";
import { estimateL1Fee } from "viem/op-stack";
import { hookAbi, vaultAbi } from "@poolsmith/abi";
import { AUTOPILOT, alignPlan, autopilotGasFor, backoffMs, spendable } from "./align-math.ts";
import { log, type Config } from "./config.ts";

const alignerAbi = parseAbi([
  "function alignAndRebalance((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint256 maxIn, uint160 sqrtPriceLimitX96, uint256[] strategyIds) payable returns (uint256 amountIn, uint256 amountOut)",
]);
const managerAbi = parseAbi([
  "function extsload(bytes32 slot) view returns (bytes32)",
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
]);

const Q96 = 2n ** 96n;
/** An oracle reading older than one heartbeat (1e6 millionths of it) is stale, as in the vault and AlignPool. */
const MAX_AGE_E6 = 1_000_000n;
/** First wait after a failed alignment, and the longest. */
const BACKOFF_BASE_MS = 15_000;
const BACKOFF_MAX_MS = 5 * 60_000;
/**
 * Gas for an ETH-selling trade is taken out of the amount offered. The estimate is doubled because the gas price can
 * rise between estimating and sending; the unspent ETH is refunded by the aligner anyway.
 */
const GAS_RESERVE_FACTOR = 2n;
/**
 * Added to an approve's gas estimate. A load-balanced RPC can estimate on a node a block behind, against a different
 * allowance. Two writes of one allowance slot differ by less than a cold zero-to-nonzero SSTORE (EIP-2929: 22,100).
 */
const APPROVE_STALE_HEADROOM = 22_100n;

export type AlignSettings = { maxEth: bigint; maxUsdc: bigint };

/** Reads the caps; throws when one is missing or not a positive amount, so the aligner never starts uncapped. */
export function readAlignSettings(env: NodeJS.ProcessEnv = process.env): AlignSettings {
  const need = (name: string) => {
    const raw = env[name]?.trim();
    if (!raw) throw new Error(`--align needs ${name}: the most the aligner may spend in one trade`);
    return raw;
  };
  let maxEth: bigint;
  let maxUsdc: bigint;
  try {
    maxEth = parseEther(need("ALIGN_MAX_ETH"));
    maxUsdc = parseUnits(need("ALIGN_MAX_USDC"), 6);
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("--align")) throw e;
    throw new Error("ALIGN_MAX_ETH and ALIGN_MAX_USDC must be plain decimal amounts such as 0.05 and 100");
  }
  if (maxEth <= 0n || maxUsdc <= 0n) throw new Error("ALIGN_MAX_ETH and ALIGN_MAX_USDC must be above zero");
  return { maxEth, maxUsdc };
}

/** Dollars per ETH to the cent, from a sqrt price (USDC raw per wei: x 1e12 is dollars per ETH). */
function dollars(sqrtPriceX96: bigint): string {
  const priceX96 = (sqrtPriceX96 * sqrtPriceX96) / Q96;
  const cents = (priceX96 * 10n ** 14n) / Q96;
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/** `dryRun` simulates and reports but sends nothing. */
export function startAligner(
  config: Config,
  publicClient: PublicClient,
  account: Account,
  dryRun: boolean,
  settings: AlignSettings,
) {
  const { chain, vault } = config;
  if (!config.aligner) throw new Error("--align needs an aligner: set ALIGNER, or add poolAligner to the deployment file");
  const aligner: Address = config.aligner;
  const walletClient = createWalletClient({ chain, transport: http(config.rpc), account });

  let busy = false;
  let failures = 0;
  let nextTryAt = 0;
  let lastCheckAt = 0;
  let lastNote = "";
  let setup: { key: PoolKey; poolId: Hex; slot: Hex; manager: Address; hook: Address; usdc: Address } | undefined;

  // Says a waiting reason once per change rather than every poll.
  function note(message: string) {
    if (message === lastNote) return;
    lastNote = message;
    log(message);
  }

  async function load() {
    if (setup) return setup;
    const [key, manager, hook] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "poolKey" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "POOL_MANAGER" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "HOOK" }),
    ]);
    const poolId = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    // Slot 6 of the PoolManager holds the pools mapping; a pool's slot0 is at keccak(poolId . 6).
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, 6n]));
    setup = { key, poolId, slot, manager, hook, usdc: key.currency1 };
    return setup;
  }

  async function poolSqrt(s: NonNullable<typeof setup>): Promise<bigint> {
    const raw = await publicClient.readContract({ address: s.manager, abi: managerAbi, functionName: "extsload", args: [s.slot] });
    return BigInt(raw) & ((1n << 160n) - 1n);
  }

  // The L2 gas and L1 data fee of the call, in wei, at the current gas price.
  async function gasCost(gas: bigint, data: Hex, value: bigint): Promise<bigint> {
    const [gasPrice, l1Fee] = await Promise.all([
      publicClient.getGasPrice(),
      chain.id === unichainSepolia.id
        ? estimateL1Fee(publicClient, { account, to: aligner, data, value, chain })
        : Promise.resolve(0n),
    ]);
    return gas * gasPrice + l1Fee;
  }

  // Strategy ids offered once and still due afterwards, so the vault skipped them (the rebalance failed or could not
  // pay): left out until the time stored here, the aligner's longest backoff, so the keeper stops paying their gas
  // and the next due strategies get their turn.
  const setAside = new Map<bigint, number>();

  // The first strategies (by id) whose rules allow a re-centre now and that are not set aside, at most what one swap
  // may carry. Offering them is extra: when the reads fail the trade still aligns the pool, with nothing offered.
  async function dueStrategies(block: bigint): Promise<bigint[]> {
    try {
      const count = await publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "strategyCount" });
      const now = Date.now();
      const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1)).filter((id) => (setAside.get(id) ?? 0) <= now);
      const due = await Promise.all(ids.map((id) => publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "isDue", args: [id] })));
      return ids.filter((_, i) => due[i]).slice(0, AUTOPILOT.maxCandidates);
    } catch (e) {
      log(`block ${block}: could not read which strategies are due (${shortMessage(e)}); aligning without offering any`);
      return [];
    }
  }

  // After a trade that offered strategies: any still due was skipped by the vault, so it is set aside for a while.
  async function setAsideSkipped(block: bigint, offered: bigint[], tradeBlock: bigint) {
    if (offered.length === 0) return;
    try {
      // Read at the trade's own block, so a node that lags behind cannot show the state from before it.
      const still = await Promise.all(offered.map((id) => publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "isDue", args: [id], blockNumber: tradeBlock })));
      offered.forEach((id, i) => {
        if (!still[i]) return setAside.delete(id);
        setAside.set(id, Date.now() + BACKOFF_MAX_MS);
        log(`block ${block}: strategy ${id} was offered but not re-centred; leaving it out for ${BACKOFF_MAX_MS / 60_000} minutes`);
      });
    } catch {
      // Unknown outcome: offer them again next time.
    }
  }

  async function check(block: bigint) {
    const s = await load();
    const [fees, [priceX96, age], sqrtBefore] = await Promise.all([
      publicClient.readContract({ address: s.hook, abi: hookAbi, functionName: "getFee" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "oraclePrice" }),
      poolSqrt(s),
    ]);
    if (priceX96 === 0n || age > MAX_AGE_E6) return note(`block ${block}: oracle has no fresh price, not aligning`);
    const plan = alignPlan(sqrtBefore, priceX96, { sell: BigInt(fees[0]), buy: BigInt(fees[1]) });
    if (!plan) {
      lastNote = "";
      return;
    }
    const { zeroForOne, limitSqrtX96 } = plan;

    const cap = zeroForOne ? settings.maxEth : settings.maxUsdc;
    const ethBalance = await publicClient.getBalance({ address: account.address });
    const balance = zeroForOne
      ? ethBalance
      : await publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
    let maxIn = spendable(cap, balance, 0n);
    if (maxIn === 0n) return note(`block ${block}: pool is off the oracle but the keeper holds no ${zeroForOne ? "ETH" : "USDC"} to sell`);

    const due = await dueStrategies(block);
    // With strategies to offer, the gas limit is the autopilot's own; without, the node's estimate is fine.
    const autopilotGas = due.length > 0 ? autopilotGasFor(due.length) : undefined;
    // An empty list is a plain alignment: the aligner then passes no hookData and the hook skips the autopilot.
    const call = (amount: bigint) => ({
      address: aligner,
      abi: alignerAbi,
      functionName: "alignAndRebalance" as const,
      args: [s.key, zeroForOne, amount, limitSqrtX96, due] as const,
      value: zeroForOne ? amount : 0n,
      gas: autopilotGas,
      account,
    });
    const encode = (amount: bigint) =>
      encodeFunctionData({ abi: alignerAbi, functionName: "alignAndRebalance", args: [s.key, zeroForOne, amount, limitSqrtX96, due] });

    if (zeroForOne) {
      // A node may refuse an estimate whose value exceeds the balance, so estimate with at most half of it.
      const probe = maxIn < balance / 2n ? maxIn : balance / 2n;
      const gas = autopilotGas ?? (await publicClient.estimateContractGas(call(probe)));
      const data = encode(maxIn);
      const reserve = (await gasCost(gas, data, maxIn)) * GAS_RESERVE_FACTOR;
      maxIn = spendable(cap, balance, reserve);
      if (maxIn === 0n) return note(`block ${block}: pool is off the oracle but the keeper's ETH does not cover the gas`);
    }

    const sell = zeroForOne ? "ETH" : "USDC";
    const fmt = (n: bigint) => (zeroForOne ? `${Number(n) / 1e18} ETH` : `${Number(n) / 1e6} USDC`);
    note("");

    // Selling USDC needs the aligner to be allowed to pull it, for this trade only.
    const setAllowance = async (amount: bigint): Promise<bigint> => {
      const args = [aligner, amount] as const;
      const gas = await publicClient.estimateContractGas({ address: s.usdc, abi: erc20Abi, functionName: "approve", args, account });
      const hash = await walletClient.writeContract({ address: s.usdc, abi: erc20Abi, functionName: "approve", args, gas: gas + APPROVE_STALE_HEADROOM, chain, account });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`approve of ${fmt(amount)} to the aligner reverted in ${hash}`);
      return receipt.blockNumber;
    };
    // Simulates the trade and settles its gas limit, both at the approval's block when there is one. A node behind that
    // block answers "resource not found" (-32001 on this RPC). Retrying once a block, for at most the first backoff, is
    // cheaper than failing: each new attempt pays for an approval and its reset, and pins to a newer block that the
    // next node may lack as well. The gas is estimated here too because an estimate at latest on a lagging node would
    // revert for want of the allowance.
    const simulateFrom = async (blockNumber: bigint | undefined) => {
      const giveUpAt = Date.now() + BACKOFF_BASE_MS;
      for (;;) {
        try {
          const { result } = await publicClient.simulateContract({ ...call(maxIn), blockNumber });
          // A dry run sends nothing, so it needs no gas limit.
          const gas = dryRun ? undefined : (autopilotGas ?? (await publicClient.estimateContractGas({ ...call(maxIn), blockNumber })));
          return { result, gas };
        } catch (e) {
          const behind = e instanceof BaseError && e.walk((x) => x instanceof ResourceNotFoundRpcError) !== null;
          if (blockNumber === undefined || !behind || Date.now() >= giveUpAt) throw e;
          await new Promise((r) => setTimeout(r, chain.blockTime ?? 1_000));
        }
      }
    };
    // Set whenever an allowance may be standing, including one an earlier failed reset left behind.
    let resetAllowance = false;
    // The block the approval landed in: the simulation reads at it or later, so a node that has not seen the approval
    // fails with a missing block (and the trade is retried) instead of with a missing allowance.
    let approvedAt: bigint | undefined;
    const allowance = zeroForOne
      ? 0n
      : await publicClient.readContract({ address: s.usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, aligner] });
    if (!zeroForOne && allowance < maxIn && dryRun) {
      log(`block ${block}: dry run, pool ${dollars(sqrtBefore)} vs oracle ${dollars(limitSqrtX96)}: would approve and sell up to ${fmt(maxIn)}`);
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
      const { result, gas } = await simulateFrom(approvedAt);
      if (dryRun) {
        log(`block ${block}: dry run, pool ${dollars(sqrtBefore)} vs oracle ${dollars(limitSqrtX96)}: would sell up to ${fmt(maxIn)}, simulated spend ${fmt(result[0])} for ${zeroForOne ? `${Number(result[1]) / 1e6} USDC` : `${Number(result[1]) / 1e18} ETH`}`);
        return;
      }
      // Sent with the gas limit settled above, so the send does no estimate of its own on a possibly lagging node.
      const hash = await walletClient.writeContract({ ...call(maxIn), gas, chain });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`alignment ${hash} reverted`);
      let swapped = "";
      let after = await poolSqrt(s);
      for (const l of receipt.logs) {
        if (l.address.toLowerCase() !== s.manager.toLowerCase()) continue;
        try {
          const ev = decodeEventLog({ abi: managerAbi, data: l.data, topics: l.topics });
          if (ev.eventName !== "Swap" || ev.args.id !== s.poolId) continue;
          const [inAmt, outAmt] = zeroForOne ? [-ev.args.amount0, ev.args.amount1] : [-ev.args.amount1, ev.args.amount0];
          // With autopilot the output includes the reward, which the PoolManager's Swap event does not show.
          swapped = `sold ${fmt(inAmt)}, got ${zeroForOne ? `${Number(outAmt) / 1e6} USDC` : `${Number(outAmt) / 1e18} ETH`}`;
          after = ev.args.sqrtPriceX96;
        } catch {
          // not an event of this ABI
        }
      }
      await setAsideSkipped(block, due, receipt.blockNumber);
      const offered = due.length > 0 ? `, offered strategies ${due.join(" and ")} to the autopilot` : "";
      log(`block ${block}: aligned in ${hash}: pool ${dollars(sqrtBefore)} -> ${dollars(after)} (oracle ${dollars(limitSqrtX96)}), ${swapped || `offered up to ${fmt(maxIn)} of ${sell}`}${offered}`);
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

  async function tick(block: bigint) {
    const now = Date.now();
    if (busy || now < nextTryAt || now - lastCheckAt < config.pollMs) return;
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
    }
  }

  log(`aligner on: PoolAligner ${aligner}, at most ${Number(settings.maxEth) / 1e18} ETH or ${Number(settings.maxUsdc) / 1e6} USDC a trade${dryRun ? " (dry run, sends nothing)" : ""}`);
  publicClient.watchBlockNumber({ onBlockNumber: tick, emitOnBegin: true });
}

type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

function shortMessage(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : "unknown error";
}
