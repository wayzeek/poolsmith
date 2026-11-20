"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Hallmark, Portrait } from "../art";
import { CreatorCell, StrategyName, Loading, LoadError, M, Row, StateBlock } from "../ui";
import { HALLMARK_GLOSS, num, sgn } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { weeksText } from "@/lib/meta";
import { replayFor } from "@/lib/replay-match";
import { shownResult } from "@/lib/results";
import { useReplay, useWorld } from "@/lib/hooks";
import { creatorRows, MIN_RECORD_WEEKS, rankStrategies } from "@/lib/stats";

export function Rankings() {
  const world = useWorld();
  const replay = useReplay();
  const router = useRouter();
  const [tab, setTab] = useState<"strategies" | "smiths">("strategies");
  const views = world.data?.views;
  const ranked = useMemo(() => (views ? rankStrategies(views) : []), [views]);
  const creators = useMemo(() => (views ? creatorRows(views) : []), [views]);
  const rankedCount = ranked.filter((r) => r.rank !== null).length;
  const cols = (
    <colgroup>
      <col style={{ width: "30%" }} /><col style={{ width: "22%" }} /><col style={{ width: "20%" }} /><col style={{ width: "16%" }} /><col style={{ width: "12%" }} />
    </colgroup>
  );

  let body;
  if (world.isError) body = <LoadError onRetry={() => void world.refetch()} />;
  else if (!views) body = <Loading what="rankings" />;
  else if (views.length === 0)
    body = (
      <StateBlock title="Nothing to rank yet" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/create">Create a strategy</Link>}>
        Strategies and creators appear here once a strategy exists.
      </StateBlock>
    );
  else if (tab === "strategies")
    body = (
      <>
        <p className="muted" style={{ maxWidth: 560, marginBottom: "var(--s3)" }}>
          Strategies are ranked by result vs holding, after fees, once they have {MIN_RECORD_WEEKS} weeks of record. That stops one lucky week from winning.{" "}
          {rankedCount === 0 ? `None has ${MIN_RECORD_WEEKS} weeks yet, so nothing is ranked.` : `${rankedCount} ranked so far.`}
        </p>
        <table style={{ tableLayout: "fixed" }}>
          {cols}
          <thead>
            <tr><th>Strategy</th><th>Creator</th><th>Rank</th><th className="r">Result vs holding, %</th><th className="r">Creator&apos;s cut, %</th></tr>
          </thead>
          <tbody>
            {ranked.map(({ view: v, rank, weeksToGo }) => {
              const rp = replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null;
              const res = shownResult(v, rp);
              return (
                <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/strategy/${v.id}`)}>
                  <td><div className="cellflex"><Hallmark seed={v.hallmark} size={32} /><div><StrategyName view={v} link copyLine /></div></div></td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>
                    {rank !== null ? <M>{`${rank}`}</M> : <>Not ranked yet<span className="sub">{weeksText(weeksToGo)} to go</span></>}
                  </td>
                  <td className="r">
                    {res ? <M>{sgn(res.pct)}</M> : "—"}
                    <span className="sub">{res?.source === "replay" ? `replayed week, ${weeksText(v.weeks)} of record` : `${weeksText(v.weeks)} of record`}</span>
                  </td>
                  <td className="r"><M>{String(v.strategy.config.royaltyE6 / 10_000)}</M></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="note" style={{ marginTop: "var(--s2)" }}>The stamp beside each name is its hallmark. {HALLMARK_GLOSS}</p>
      </>
    );
  else
    body = (
      <>
        <p className="muted" style={{ maxWidth: 560, marginBottom: "var(--s3)" }}>A creator makes strategies. Their rank comes only from the records of their strategies, never from votes.</p>
        <table style={{ tableLayout: "fixed" }}>
          {cols}
          <thead>
            <tr><th>Creator</th><th>Rank</th><th className="r">Strategies</th><th className="r">Earned, $</th><th></th></tr>
          </thead>
          <tbody>
            {creators.map((c) => (
              <tr key={c.address} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/smith/${c.address}`)}>
                <td><div className="cellflex"><Portrait address={c.address} /><Link className="nm nn" href={`/smith/${c.address}`}>{shortAddress(c.address)}</Link></div></td>
                <td>{c.rank}</td>
                <td className="r"><M>{String(c.strategies.length)}</M></td>
                <td className="r"><M>{num(c.earned, 2)}</M></td>
                <td></td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 style={{ margin: "var(--s5) 0 var(--s3)" }}>What earns each rank</h2>
        <div className="rows">
          <Row k="Apprentice">Has created a strategy.</Row>
          <Row k="Journeyman">Has a strategy with at least {MIN_RECORD_WEEKS} weeks of record.</Row>
          <Row k="Master">Has a strategy with at least {MIN_RECORD_WEEKS} weeks of record that is ahead of holding, after the creator&apos;s cut.</Row>
        </div>
      </>
    );

  return (
    <main id="main">
      <div className="wrap">
        <h1>Rankings</h1>
        <div style={{ marginTop: "var(--s4)" }}>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "strategies"} onClick={() => setTab("strategies")}>Strategies</button>
            <button role="tab" aria-selected={tab === "smiths"} onClick={() => setTab("smiths")}>Creators</button>
          </div>
          {body}
        </div>
      </div>
    </main>
  );
}
