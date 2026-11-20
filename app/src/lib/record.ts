import type { RecordEntry } from "./chain-data";

export type RecordSummary = {
  deposits: number;
  withdrawals: number;
  rebalances: number;
  /** All values in USDC raw units, ETH legs priced at the price given. */
  deposited: number;
  depositedBySmith: number;
  feesCollected: number;
  royaltiesPaid: number;
  /** Sum of every withdrawal's result against holding. */
  resultVsHold: number;
};

export function summarise(entries: RecordEntry[], smith: string, price: number): RecordSummary {
  const out: RecordSummary = {
    deposits: 0,
    withdrawals: 0,
    rebalances: 0,
    deposited: 0,
    depositedBySmith: 0,
    feesCollected: 0,
    royaltiesPaid: 0,
    resultVsHold: 0,
  };
  for (const e of entries) {
    if (e.kind === "deposit") {
      const v = Number(e.amount0) * price + Number(e.amount1);
      out.deposits++;
      out.deposited += v;
      if (e.account.toLowerCase() === smith.toLowerCase()) out.depositedBySmith += v;
    } else if (e.kind === "withdrawal") {
      out.withdrawals++;
      // priced at the reference price the withdrawal itself recorded, falling back to today's when it recorded none
      const p = e.priceX96 > 0n ? Number(e.priceX96) / 2 ** 96 : price;
      out.royaltiesPaid += Number(e.royalty0) * p + Number(e.royalty1);
      out.resultVsHold += Number(e.resultVsHold);
    } else if (e.kind === "rebalance") {
      out.rebalances++;
    } else if (e.kind === "fees") {
      out.feesCollected += Number(e.fee0) * price + Number(e.fee1);
    }
  }
  return out;
}

/** The pool tick nearest a price given as USDC raw per wei. */
export function tickOfPrice(price: number): number | null {
  if (!(price > 0) || !Number.isFinite(price)) return null;
  return Math.round(Math.log(price) / Math.log(1.0001));
}

/** USD price of one ETH at a tick of the pool (USDC raw per wei = 1.0001^tick). */
export function tickToUsd(tick: number): number {
  return Math.pow(1.0001, tick) * 1e12;
}
