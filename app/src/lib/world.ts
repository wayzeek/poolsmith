import type { Address, PublicClient } from "viem";
import { loadAccount, loadAllLogs, loadAllStrategies, loadBlockTimes, type DepositLog } from "./chain-data.ts";
import type { Deployment } from "./chains.ts";
import { strategyView, type FeeLog, type Holder, type PriceInputs, type StrategyView } from "./stats.ts";

export type World = {
  /** Timestamp of the latest block: "now" for weeks of record and the 7-day fee window. */
  now: number;
  views: StrategyView[];
  /** Current accounts, keyed `${id}:${lowercase address}`. */
  holders: Map<string, Holder>;
  /** Every deposit, keyed the same way. */
  deposits: Map<string, DepositLog[]>;
};

export const accountKey = (id: number, who: string) => `${id}:${who.toLowerCase()}`;

/** Everything the registry pages show, read in one pass from the vault's state and logs. */
export async function loadWorld(client: PublicClient, d: Deployment, chainId: number, market: PriceInputs): Promise<World> {
  const [strategies, logs, head] = await Promise.all([loadAllStrategies(client, d), loadAllLogs(client, d), client.getBlock()]);
  const now = Number(head.timestamp);

  const deposits = new Map<string, DepositLog[]>();
  for (const dep of logs.deposits) {
    const k = accountKey(dep.strategyId, dep.account);
    deposits.set(k, [...(deposits.get(k) ?? []), dep]);
  }

  const feeTimes = await loadBlockTimes(client, chainId, logs.fees.map((f) => f.block));
  const fees: FeeLog[] = logs.fees.map((f) => ({ strategyId: f.strategyId, fee0: f.fee0, fee1: f.fee1, time: feeTimes.get(f.block) ?? 0 }));

  const holders = new Map<string, Holder>();
  await Promise.all(
    [...deposits.keys()].map(async (k) => {
      const [id, who] = k.split(":");
      const account = deposits.get(k)![0].account as Address;
      holders.set(k, { account, data: await loadAccount(client, d, Number(id), who as Address) });
    }),
  );

  const views = strategies.map((s) =>
    strategyView(
      {
        strategy: s,
        name: logs.names.get(s.id) || `Strategy ${s.id}`,
        holders: [...holders.entries()].filter(([k]) => k.startsWith(`${s.id}:`)).map(([, h]) => h),
        withdrawals: logs.withdrawals.filter((w) => w.strategyId === s.id),
        fees: fees.filter((f) => f.strategyId === s.id),
      },
      market,
      now,
    ),
  );
  return { now, views, holders, deposits };
}
