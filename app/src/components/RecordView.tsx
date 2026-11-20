"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { fmtDate, fmtEth, fmtSignedUsdc, resultTone, fmtUsdc, fmtPct, shortAddress } from "@/lib/format";
import { useMarket, useRecord } from "@/lib/hooks";
import { summarise, tickToUsd } from "@/lib/record";
import type { RecordEntry } from "@/lib/chain-data";
import type { StrategyData } from "@/lib/types";

function who(addr: string, me?: string) {
  return me && addr.toLowerCase() === me.toLowerCase() ? "You" : shortAddress(addr);
}

function describe(e: RecordEntry, me?: string): string {
  switch (e.kind) {
    case "forged":
      return `Forged by ${who(e.smith, me)}${e.isCopy ? ", labelled a copy" : ", first registered"}${e.parent > 0n ? `, reforged from strategy ${e.parent}` : ""}.`;
    case "deposit":
      return `${who(e.account, me)} deposited ${fmtEth(e.amount0)} and ${fmtUsdc(e.amount1)}.`;
    case "withdrawal": {
      const r = e.royalty0 > 0n || e.royalty1 > 0n ? `Royalty ${fmtEth(e.royalty0)} and ${fmtUsdc(e.royalty1)}.` : "No royalty.";
      return `${who(e.account, me)} withdrew ${fmtEth(e.payout0)} and ${fmtUsdc(e.payout1)}, ${fmtSignedUsdc(e.resultVsHold)} against holding. ${r}`;
    }
    case "rebalance":
      return `Range moved to $${Math.round(tickToUsd(e.baseLower)).toLocaleString("en-US")} to $${Math.round(tickToUsd(e.baseUpper)).toLocaleString("en-US")} by ${who(e.caller, me)}${e.reward0 > 0n || e.reward1 > 0n ? `, paid ${e.reward0 > 0n ? fmtEth(e.reward0) : fmtUsdc(e.reward1)}` : ""}.`;
    case "fees":
      return `Fees collected: ${fmtEth(e.fee0)} and ${fmtUsdc(e.fee1)}.`;
  }
}

const KIND: Record<RecordEntry["kind"], string> = {
  forged: "Forged",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  rebalance: "Rebalance",
  fees: "Fees",
};

export function RecordView({ strategy }: { strategy: StrategyData }) {
  const { address } = useAccount();
  const record = useRecord(strategy.id);
  const market = useMarket();

  if (record.isLoading) return <p className="hint">Reading the record from the vault&rsquo;s events.</p>;
  if (record.error || !record.data)
    return (
      <p className="error" role="alert">
        Could not read the event log. Reload, or check that your node serves log queries.
      </p>
    );
  const price = market.data?.price ?? 0;
  const sum = summarise(record.data, strategy.smith, price);
  const concentration = sum.deposited > 0 ? (sum.depositedBySmith / sum.deposited) * 100 : null;
  const rows = [...record.data].reverse();

  return (
    <div className="stack" style={{ gap: 32 }}>
      <dl className="facts" style={{ margin: 0 }}>
        <div className="fact">
          <dt>Deposits</dt>
          <dd className="num">{sum.deposits}</dd>
        </div>
        <div className="fact">
          <dt>Withdrawals</dt>
          <dd className="num">{sum.withdrawals}</dd>
        </div>
        <div className="fact">
          <dt>Rebalances</dt>
          <dd className="num">{sum.rebalances}</dd>
        </div>
        <div className="fact">
          <dt>Fees collected</dt>
          <dd className="num">{fmtUsdc(Math.round(sum.feesCollected))}</dd>
        </div>
        <div className="fact">
          <dt>Royalties paid</dt>
          <dd className="num">{fmtUsdc(Math.round(sum.royaltiesPaid))}</dd>
          <dd className="hint">Each priced at the oracle price of its exit.</dd>
        </div>
        <div className="fact">
          <dt>Withdrawn results against holding</dt>
          <dd className={`num ${sum.withdrawals === 0 ? "" : resultTone(Math.round(sum.resultVsHold))}`}>
            {sum.withdrawals === 0 ? "None yet" : fmtSignedUsdc(Math.round(sum.resultVsHold))}
          </dd>
        </div>
      </dl>
      <div className="field">
        <div className="field-label">Funding from the smith</div>
        {concentration === null ? (
          <p className="hint">No deposits recorded yet.</p>
        ) : (
          <>
            <div className="meter" role="img" aria-label={`The smith supplied ${fmtPct(concentration)} percent of deposits`}>
              <span style={{ width: `${Math.min(100, concentration)}%` }} />
            </div>
            <p className="hint">
              The smith supplied {fmtPct(concentration)}% of the value deposited, valued at today&rsquo;s oracle price. A smith who funds most of a strategy can wash-trade
              fees back to themselves, so read its record with that in mind.
            </p>
          </>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>What</th>
              <th>Details</th>
              <th className="r col-block">Block</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={`${e.block}-${e.logIndex}`}>
                <td className="num">{fmtDate(e.time)}</td>
                <td>{KIND[e.kind]}</td>
                <td>{describe(e, address)}</td>
                <td className="r num col-block">{e.block.toString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {strategy.parent > 0n && (
        <p className="hint">
          Reforged from <Link href={`/strategy/${strategy.parent}`}>strategy {strategy.parent.toString()}</Link>, whose record stays with it.
        </p>
      )}
    </div>
  );
}
