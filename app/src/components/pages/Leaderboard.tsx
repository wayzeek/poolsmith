"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Hallmark, Portrait } from "../art";
import { Emblem } from "../Badges";
import { smithBadges } from "@/lib/badges";
import { CreatorCell, Signed, StrategyName, Loading, LoadError, M, Row, StateBlock } from "../ui";
import { usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { weeksText } from "@/lib/meta";
import { replayFor } from "@/lib/replay-match";
import { shownChange, shownResult } from "@/lib/results";
import { useReplay, useWorld } from "@/lib/hooks";
import { creatorRows, MIN_RECORD_WEEKS, rankStrategies } from "@/lib/stats";

export function Leaderboard() {
  const world = useWorld();
  const replay = useReplay();
  const router = useRouter();
  const [tab, setTab] = useState<"strategies" | "smiths">("strategies");
  const views = world.data?.views;
  const ranked = useMemo(() => {
    const rows = views ? rankStrategies(views) : [];
    // Unranked strategies follow the ranked ones, ordered by vs holding, replay included, so the list still reads sensibly.
    const by = (r: (typeof rows)[number]) => {
      const rp = replay.data ? replayFor(r.view.strategy.config, replay.data.data, replay.data.settings) : null;
      return shownResult(r.view, rp)?.pct ?? -Infinity;
    };
    const ranks = rows.filter((r) => r.rank !== null);
    const rest = rows.filter((r) => r.rank === null).sort((a, b) => by(b) - by(a) || a.view.id - b.view.id);
    return [...ranks, ...rest];
  }, [views, replay.data]);
  const creators = useMemo(() => (views ? creatorRows(views) : []), [views]);
  const rankedCount = ranked.filter((r) => r.rank !== null).length;
  const colsCreators = (
    <colgroup>
      <col style={{ width: "30%" }} /><col style={{ width: "22%" }} /><col style={{ width: "20%" }} /><col style={{ width: "16%" }} /><col style={{ width: "12%" }} />
    </colgroup>
  );
  const cols = (
    <colgroup>
      <col style={{ width: "28%" }} /><col style={{ width: "20%" }} /><col style={{ width: "14%" }} /><col style={{ width: "13%" }} /><col style={{ width: "13%" }} /><col style={{ width: "12%" }} />
    </colgroup>
  );

  let body;
  if (world.isError) body = <LoadError onRetry={() => void world.refetch()} />;
  else if (!views) body = <Loading what="leaderboard" />;
  else if (views.length === 0)
    body = (
      <StateBlock title="Nothing to rank" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/create">Forge a strategy</Link>}>
        The leaderboard starts with the first strategy.
      </StateBlock>
    );
  else if (tab === "strategies")
    body = (
      <>
        <p className="muted" style={{ marginBottom: "var(--s3)" }}>
          {rankedCount === 0 ? `Nothing is ranked yet: a strategy needs ${MIN_RECORD_WEEKS} weeks of record. Listed by vs holding.` : `Ranked by vs holding after ${MIN_RECORD_WEEKS} weeks of record.`}
        </p>
        <table style={{ tableLayout: "fixed" }}>
          {cols}
          <thead>
            <tr><th>Strategy</th><th>Creator</th><th>Rank</th><th className="r">Change</th><th className="r">vs holding</th><th className="r">Cut</th></tr>
          </thead>
          <tbody>
            {ranked.map(({ view: v, rank, weeksToGo }) => {
              const rp = replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null;
              const res = shownResult(v, rp);
              return (
                <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/strategy/${v.id}`)}>
                  <td><div className="cellflex" style={{ gap: "var(--s1)" }}><Hallmark seed={v.hallmark} size={24} /><div><StrategyName view={v} link copyLine badges /></div></div></td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>
                    {rank !== null ? <M>{`#${rank}`}</M> : <span className="muted" title={`${weeksText(weeksToGo)} to go`}>Not ranked</span>}
                  </td>
                  <td className="r"><Signed value={shownChange(v, rp)?.pct ?? null} /></td>
                  <td className="r">
                    <Signed value={res?.pct ?? null} />
                    {res?.source === "replay" ? <span className="inl">replay</span> : null}
                  </td>
                  <td className="r"><M>{`${v.strategy.config.royaltyE6 / 10_000}%`}</M></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </>
    );
  else
    body = (
      <>
        <p className="muted" style={{ marginBottom: "var(--s3)" }}>Ranks come from strategy records, never votes.</p>
        <table style={{ tableLayout: "fixed" }}>
          {colsCreators}
          <thead>
            <tr><th>Creator</th><th>Rank</th><th>Badges</th><th className="r">Strategies</th><th className="r">Earned</th></tr>
          </thead>
          <tbody>
            {creators.map((c) => (
              <tr key={c.address} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/smith/${c.address}`)}>
                <td><div className="cellflex"><Portrait address={c.address} /><Link className="nm nn" href={`/smith/${c.address}`}>{shortAddress(c.address)}</Link></div></td>
                <td>{c.rank}</td>
                <td><span className="badges" style={{ marginLeft: 0 }}>{smithBadges(c.strategies).map((id) => <Emblem key={id} id={id} />)}</span></td>
                <td className="r"><M>{String(c.strategies.length)}</M></td>
                <td className="r"><M>{usd(c.earned, 2)}</M></td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 style={{ margin: "var(--s5) 0 var(--s3)" }}>Ranks</h2>
        <div className="rows">
          <Row k="Apprentice">Made a strategy.</Row>
          <Row k="Journeyman">A strategy with {MIN_RECORD_WEEKS} weeks of record.</Row>
          <Row k="Master">…that beat holding after the cut.</Row>
        </div>
      </>
    );

  return (
    <main id="main">
      <div className="wrap">
        <h1>Leaderboard</h1>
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
