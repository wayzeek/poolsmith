// Which strategies a swap through the PoolAligner offers to the hook's autopilot, shared by the aligner and the trader.
// Each keeps its own set-aside map, so one's skipped strategies do not hold back the other's.
import type { Address, PublicClient } from "viem";
import { vaultAbi } from "@poolsmith/abi";
import { AUTOPILOT } from "./align-math.ts";
import { log, shortMessage } from "./config.ts";

/** How long a strategy the vault skipped is left out: the aligner's longest backoff. */
export const SET_ASIDE_MS = 5 * 60_000;

/** Strategy id to the wall-clock millisecond before which it is not offered again. */
export type SetAside = Map<bigint, number>;

/**
 * The first strategies (by id) whose rules allow a re-centre now and that are not set aside, at most what one swap
 * may carry. Offering them is extra: when the reads fail the swap still goes ahead, with nothing offered. `doing`
 * names the swap in the log line ("aligning", "trading").
 */
export async function dueStrategies(
  client: PublicClient,
  vault: Address,
  setAside: SetAside,
  block: bigint,
  doing = "aligning",
): Promise<bigint[]> {
  try {
    const count = await client.readContract({ address: vault, abi: vaultAbi, functionName: "strategyCount" });
    const now = Date.now();
    const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1)).filter((id) => (setAside.get(id) ?? 0) <= now);
    const due = await Promise.all(ids.map((id) => client.readContract({ address: vault, abi: vaultAbi, functionName: "isDue", args: [id] })));
    return ids.filter((_, i) => due[i]).slice(0, AUTOPILOT.maxCandidates);
  } catch (e) {
    log(`block ${block}: could not read which strategies are due (${shortMessage(e)}); ${doing} without offering any`);
    return [];
  }
}

/**
 * After a swap that offered strategies: any still due was skipped by the vault (the rebalance failed or could not
 * pay), so it is set aside for SET_ASIDE_MS and the sender stops paying its gas while the next due ones get a turn.
 */
export async function setAsideSkipped(
  client: PublicClient,
  vault: Address,
  setAside: SetAside,
  block: bigint,
  offered: bigint[],
  tradeBlock: bigint,
) {
  if (offered.length === 0) return;
  try {
    // Read at the trade's own block, so a node that lags behind cannot show the state from before it.
    const still = await Promise.all(offered.map((id) => client.readContract({ address: vault, abi: vaultAbi, functionName: "isDue", args: [id], blockNumber: tradeBlock })));
    offered.forEach((id, i) => {
      if (!still[i]) return setAside.delete(id);
      setAside.set(id, Date.now() + SET_ASIDE_MS);
      log(`block ${block}: strategy ${id} was offered but not re-centred; leaving it out for ${SET_ASIDE_MS / 60_000} minutes`);
    });
  } catch {
    // Unknown outcome: offer them again next time.
  }
}
