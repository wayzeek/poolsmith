import type { Address, PublicClient } from "viem";
import { loadAccount, loadAllLogs, loadAllStrategies, loadBlockTimes, loadPricesAt, type DepositLog, type RebalanceLog } from "./chain-data.ts";
import { putInValue } from "./position.ts";
import type { Deployment } from "./chains.ts";
import { countBandMoves, strategyView, type FeeLog, type Holder, type PriceInputs, type StrategyView } from "./stats.ts";

export type World = {
  /** Timestamp of the latest block: "now" for weeks of record and the 7-day fee window. */
  now: number;
  views: StrategyView[];
  /** Current accounts, keyed `${id}:${lowercase address}`. */
  holders: Map<string, Holder>;
  /** Every deposit, keyed the same way. */
  deposits: Map<string, DepositLog[]>;
  /** Every rebalance of every strategy. */
  rebalances: RebalanceLog[];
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

  const prices = await loadPricesAt(client, d, chainId, logs.deposits.map((x) => x.block), market.price);
  const earliest = (blocks: bigint[]) => blocks.reduce((a, b) => (a < b ? a : b));
  const outsideBlock = new Map<number, bigint>();
  const firstBlock = new Map<number, bigint>();
  for (const s of strategies) {
    const mine = logs.deposits.filter((x) => x.strategyId === s.id);
    const outside = mine.filter((x) => x.account.toLowerCase() !== s.smith.toLowerCase()).map((x) => x.block);
    if (outside.length) outsideBlock.set(s.id, earliest(outside));
    if (mine.length) firstBlock.set(s.id, earliest(mine.map((x) => x.block)));
  }
  const depositTimes = await loadBlockTimes(client, chainId, [...outsideBlock.values(), ...firstBlock.values()]);

  const holders = new Map<string, Holder>();
  await Promise.all(
    [...deposits.keys()].map(async (k) => {
      const [id, who] = k.split(":");
      const deps = deposits.get(k)!;
      const data = await loadAccount(client, d, Number(id), who as Address);
      const putIn = putInValue(
        deps.map((x) => ({ amount0: Number(x.amount0), amount1: Number(x.amount1), price: prices.get(x.block) ?? market.price })),
        Number(data.basis0),
        Number(data.basis1),
        market.price,
      );
      holders.set(k, { account: deps[0].account as Address, data, putIn });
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
        firstOutsideDeposit: outsideBlock.has(s.id) ? (depositTimes.get(outsideBlock.get(s.id)!) ?? null) : null,
        // A missing block time falls back to the forge time, so the age is always a finite number.
        launchedAt: (firstBlock.has(s.id) ? depositTimes.get(firstBlock.get(s.id)!) : undefined) ?? Number(s.forgedAt),
        bandMoves: countBandMoves(logs.rebalances, s.id, logs.forgeTx.get(s.id)),
      },
      market,
      now,
    ),
  );
  return { now, views, holders, deposits, rebalances: logs.rebalances };
}
