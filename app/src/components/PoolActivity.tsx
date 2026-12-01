"use client";

import Link from "next/link";
import { useState } from "react";
import { explorerOf } from "@/lib/chains";
import { num, usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { useDeployment, useRegistry, useWorld } from "@/lib/hooks";
import { usePoolActivity, usePoolStats, type ActivityFilter, type ActivityRow } from "@/lib/pool-activity";
import { Portrait } from "./art";
import { M, Stat } from "./ui";

const FILTERS: { key: ActivityFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "swaps", label: "Swaps" },
  { key: "liquidity", label: "Liquidity" },
  { key: "strategy", label: "This strategy" }, // Shown as "<name> only" on the page.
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
      <Stat label="LP fees, 24h"><M>{stats ? usd(stats.fees24h, 2) : "n/a"}</M></Stat>
      <Stat label="In the pool"><M>{usd(tvl)}</M></Stat>
    </div>
  );
}

/**
 * Everything that happens in the pool, newest first: swaps, and the vault's deposits, withdrawals, forges and band
 * moves, refreshed every ten seconds. Band moves are the blue rows. Older rows load on request.
 */
export function PoolActivity({ strategyId, name }: { strategyId: number; name: string }) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const q = usePoolActivity(filter, strategyId);
  const rows = q.rows;
  return (
    <section className="poolfeed" aria-label="Pool activity">
      <p className="note poolnote">Every strategy shares this one pool, so this shows everything that happens in it.</p>
      <div className="quick" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.key === "strategy" ? <><bdi>{name}</bdi> only</> : f.label}</button>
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
              <tr><th>When</th><th>Type</th><th className="r">ETH</th><th className="r">USDC</th><th className="r">Price</th><th className="r">LP fee</th><th className="by">By</th></tr>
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

/** "12s", "3m", "2h", "5d": short enough never to be cut, the exact time is on hover. */
function shortAgo(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

const feeText = (fee: number | undefined) => (fee === undefined ? "" : fee < 0.01 ? "<$0.01" : usd(fee, 2));

function Row({ r }: { r: ActivityRow }) {
  const { chainId, deployment } = useDeployment();
  const world = useWorld();
  const reg = useRegistry();
  const base = explorerOf(chainId);
  const now = world.data?.now ?? Math.floor(Date.now() / 1000);
  const when = shortAgo(now - r.time);
  const exact = new Date(r.time * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const view = r.strategyId !== null ? world.data?.views.find((v) => v.id === r.strategyId) : undefined;
  const isSmith = !!world.data?.views.some((v) => v.smith.toLowerCase() === r.who.toLowerCase());
  // Poolsmith's own wallets and contracts by name; the names live in the deployment file, not here.
  const wallets = Object.fromEntries(Object.entries(deployment?.wallets ?? {}).map(([a, n]) => [a.toLowerCase(), n]));
  const nameOf = (a: string | undefined) => {
    if (!a || !deployment) return null;
    const k = a.toLowerCase();
    return wallets[k] ?? (k === deployment.poolAligner?.toLowerCase() ? "Price aligner" : k === deployment.zapper.toLowerCase() ? "Zapper" : null);
  };
  const known = nameOf(r.who);
  const who = known ?? shortAddress(r.who);
  const via = r.via && r.via.toLowerCase() !== r.who.toLowerCase() ? nameOf(r.via) : null;
  // Four decimals of ETH and two of USDC; an amount too small to show says so rather than reading as zero.
  const eth = !r.eth ? "" : r.eth < 0.00005 ? "<0.0001" : r.eth.toFixed(4);
  const usdc = !r.usdc ? "" : r.usdc < 0.005 ? "<0.01" : num(r.usdc, 2);
  const isSwap = r.kind === "buy" || r.kind === "sell";
  const fee = isSwap ? feeText(r.feeUsd) : "";
  const type = (
    <>
      <span className={r.kind === "move" ? "actmove" : undefined}>{KIND[r.kind]}</span>
      {view ? (
        <>
          {" "}
          <Link className="muted actstrat" href={`/strategies/${view.id}`}>{reg.name(view)}</Link>
        </>
      ) : null}
    </>
  );
  const facts = [
    eth ? `${eth} ETH` : null,
    usdc ? `${usdc} USDC` : null,
    r.kind === "move" && r.low && r.high ? `band ${usd(r.low)} to ${usd(r.high)}` : r.price ? `at ${usd(r.price)}` : null,
    fee ? `LP fee ${fee}` : null,
    via ? `${who} via ${via}` : who,
  ].filter(Boolean).join(" · ");
  return (
    <tr className={r.kind === "move" ? "moverow" : undefined}>
      <td className="cname">
        {base ? <a className="link nn" href={`${base}/tx/${r.tx}`} target="_blank" rel="noopener" title={exact}>{when}</a> : <span className="nn" title={exact}>{when}</span>}
      </td>
      <td className="ckey">{type}</td>
      <td className="r nn">{eth}</td>
      <td className="r nn">{usdc}</td>
      <td className="r nn">{r.price ? usd(r.price) : ""}</td>
      <td className="r nn">{fee}</td>
      <td className="by" title={via ? `Through the ${via.toLowerCase()}` : undefined}>
        {isSmith ? (
          <Link className="bycell" href={`/smiths/${r.who}`}>
            <Portrait address={r.who} />
            <span className="nn">{who}</span>
          </Link>
        ) : base && !known ? (
          <a className="nn link" href={`${base}/address/${r.who}`} target="_blank" rel="noopener">{who}</a>
        ) : (
          <span>{who}</span>
        )}
      </td>
      <td className="mfacts">{facts}</td>
    </tr>
  );
}
