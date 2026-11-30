"use client";

import Link from "next/link";
import { useState } from "react";
import { explorerOf } from "@/lib/chains";
import { usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { useDeployment, useRegistry, useWorld } from "@/lib/hooks";
import { agoText } from "@/lib/meta";
import { usePoolActivity, usePoolStats, type ActivityFilter, type ActivityRow } from "@/lib/pool-activity";
import { Portrait } from "./art";
import { M, Stat } from "./ui";

const FILTERS: { key: ActivityFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "swaps", label: "Swaps" },
  { key: "liquidity", label: "Liquidity" },
  { key: "strategy", label: "This strategy" },
];
const KIND: Record<ActivityRow["kind"], string> = { buy: "Buy ETH", sell: "Sell ETH", deposit: "Deposit", withdraw: "Withdraw", forge: "Forged", move: "Band move" };

/** The pool's numbers in one row: its price against Chainlink's, the last day's trading, and what sits in it. */
export function PoolStatsRow({ pool, oracle, tvl }: { pool: number | null; oracle: number; tvl: number }) {
  const stats = usePoolStats().data;
  return (
    <div className="strip bare facts poolstats">
      <Stat label="Pool price"><M>{pool !== null ? usd(pool) : "n/a"}</M></Stat>
      <Stat label="Chainlink"><M>{usd(oracle)}</M></Stat>
      <Stat label="Volume, 24h"><M>{stats ? usd(stats.volume24h) : "n/a"}</M></Stat>
      <Stat label="Fees, 24h"><M>{stats ? usd(stats.fees24h, 2) : "n/a"}</M></Stat>
      <Stat label="In the pool"><M>{usd(tvl)}</M></Stat>
    </div>
  );
}

/**
 * Everything that happens in the pool, newest first: swaps, and the vault's deposits, withdrawals, forges and band
 * moves, refreshed every ten seconds. Band moves are the blue rows. Older rows load on request.
 */
export function PoolActivity({ strategyId }: { strategyId: number }) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const q = usePoolActivity(filter, strategyId);
  const rows = q.rows;
  return (
    <section className="poolfeed" aria-label="Pool activity">
      <div className="quick" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
        ))}
      </div>
      {q.unavailable ? (
        <p className="muted">Pool activity isn&apos;t available yet. It shows here once the indexer serves it.</p>
      ) : q.loading ? (
        <p className="muted">Reading the pool…</p>
      ) : rows.length === 0 ? (
        <p className="muted">Nothing here yet.</p>
      ) : (
        <>
          <table className="dense stack activity">
            <thead>
              <tr><th>When</th><th>Type</th><th className="r">ETH</th><th className="r">USDC</th><th className="r">Price</th><th className="by">By</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => <Row key={`${r.blockNumber}:${r.logIndex}`} r={r} />)}
            </tbody>
          </table>
          {q.hasMore ? (
            <p style={{ marginTop: "var(--s2)" }}>
              <button className="link" disabled={q.loadingMore} onClick={q.loadMore}>
                {q.loadingMore ? "Loading…" : "Load more"}
              </button>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function Row({ r }: { r: ActivityRow }) {
  const { chainId, deployment } = useDeployment();
  const world = useWorld();
  const reg = useRegistry();
  const base = explorerOf(chainId);
  const now = world.data?.now ?? Math.floor(Date.now() / 1000);
  const when = `${agoText(Math.max(1, now - r.time))} ago`;
  const view = r.strategyId !== null ? world.data?.views.find((v) => v.id === r.strategyId) : undefined;
  const isSmith = !!world.data?.views.some((v) => v.smith.toLowerCase() === r.who.toLowerCase());
  const nameOf = (a: string | undefined) =>
    !a || !deployment ? null : a.toLowerCase() === deployment.poolAligner?.toLowerCase() ? "Price aligner" : a.toLowerCase() === deployment.zapper.toLowerCase() ? "Zapper" : null;
  // The account behind the row; a swap through one of Poolsmith's own contracts also says which.
  const known = nameOf(r.who);
  const who = known ?? shortAddress(r.who);
  const via = r.via && r.via.toLowerCase() !== r.who.toLowerCase() ? nameOf(r.via) : null;
  const amount = (n: number, d: number) => (n ? n.toFixed(d) : "");
  const type = (
    <>
      <span className={r.kind === "move" ? "actmove" : undefined}>{KIND[r.kind]}</span>
      {view ? (
        <>
          {" · "}
          <Link className="muted" href={`/strategies/${view.id}`}>{reg.name(view)}</Link>
        </>
      ) : null}
    </>
  );
  const facts = [
    r.eth ? `${amount(r.eth, 4)} ETH` : null,
    r.usdc ? `${amount(r.usdc, 2)} USDC` : null,
    r.kind === "move" && r.low && r.high ? `band ${usd(r.low)} to ${usd(r.high)}` : r.price ? `at ${usd(r.price)}` : null,
    via ? `${who} via ${via}` : who,
  ].filter(Boolean).join(" · ");
  return (
    <tr className={r.kind === "move" ? "moverow" : undefined}>
      <td className="cname">{base ? <a className="link" href={`${base}/tx/${r.tx}`} target="_blank" rel="noopener">{when}</a> : when}</td>
      <td className="ckey">{type}</td>
      <td className="r nn">{amount(r.eth, 4)}</td>
      <td className="r nn">{amount(r.usdc, 2)}</td>
      <td className="r nn">{r.price ? usd(r.price) : ""}</td>
      <td className="by" title={via ? `Through the ${via.toLowerCase()}` : undefined}>
        {isSmith ? (
          <Link className="bycell" href={`/smiths/${r.who}`}>
            <Portrait address={r.who} />
            <span className="nn">{who}</span>
          </Link>
        ) : base && !known ? (
          <a className="nn link" href={`${base}/address/${r.who}`} target="_blank" rel="noopener">{who}</a>
        ) : (
          <span className={known ? undefined : "nn"}>{who}</span>
        )}
      </td>
      <td className="mfacts">{facts}</td>
    </tr>
  );
}
