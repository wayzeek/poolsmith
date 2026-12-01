"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Portrait } from "../art";
import { RowPiece, pieceSlot } from "../RowPiece";
import { RankRows } from "../RankRows";
import { Emblem } from "../Badges";
import { smithBadges } from "@/lib/badges";
import { Spark } from "../DotChart";
import { Tip } from "../Tip";
import { CreatorCell, StrategyName, Loading, LoadError, M, StateBlock, VsHolding } from "../ui";
import { usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { sparkDomain } from "@/lib/results";
import { useWorld } from "@/lib/hooks";
import { daysText, rankedText } from "@/lib/live-words";
import { creatorRows, rankStrategies, rankedFrom, type StrategyView } from "@/lib/stats";
import type { StrategyRecord } from "@/lib/world";

export function Leaderboard() {
  const world = useWorld();
  const router = useRouter();
  const [tab, setTab] = useState<"strategies" | "smiths">("strategies");
  const views = world.data?.views;
  const now = world.data?.now ?? 0;
  const ranked = useMemo(() => {
    const rows = views ? rankStrategies(views, now) : [];
    // Unranked strategies follow the ranked ones, ordered by the same record against holding, so the list still reads sensibly.
    const by = (r: (typeof rows)[number]) => r.view.recordPct ?? -Infinity;
    const ranks = rows.filter((r) => r.rank !== null);
    const rest = rows.filter((r) => r.rank === null).sort((a, b) => by(b) - by(a) || a.view.id - b.view.id);
    return [...ranks, ...rest];
  }, [views, now]);
  const creators = useMemo(() => (views ? creatorRows(views, now) : []), [views, now]);
  const records = world.data?.records;
  const domain = sparkDomain(ranked.map((r) => records?.get(r.view.id)?.series ?? null));
  const slot = pieceSlot(ranked.map((r) => r.view));
  const colsCreators = (
    <colgroup>
      <col style={{ width: "30%" }} /><col style={{ width: "22%" }} /><col style={{ width: "20%" }} /><col style={{ width: "16%" }} /><col style={{ width: "12%" }} />
    </colgroup>
  );

  let body;
  if (world.isError) body = <LoadError onRetry={() => void world.refetch()} />;
  else if (!views) body = <Loading what="leaderboard" />;
  else if (views.length === 0)
    body = (
      <StateBlock title="Nothing to rank" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/forge">Forge a strategy</Link>}>
      </StateBlock>
    );
  else if (tab === "strategies")
    body = (
      <>
        <table className="dense stack">
          <thead>
            <tr><th>Strategy</th><th>Creator</th><th title="Ranked once live a week and its band has moved.">Rank</th><th>Since launch</th><th className="r">vs just holding</th><th className="r">Live for</th><th className="r">Deposited</th><th className="r">Cut</th></tr>
          </thead>
          <tbody>
            {ranked.map(({ view: v, rank }) => {
              const record = records?.get(v.id);
              return (
                <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/strategies/${v.id}`)}>
                  <td className="cname"><div className="cellflex" style={{ gap: "var(--s1)" }}><RowPiece view={v} slot={slot} /><div><StrategyName view={v} link copyLine badges /></div></div></td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>
                    {rank !== null ? <M>{`#${rank}`}</M> : <Tip focusable label="Not ranked" text={unrankedText(v, record, now)}><span className="muted"><M>–</M></span></Tip>}
                  </td>
                  <td>{record?.series ? <Spark strat={record.series.strat} hold={record.series.hold} putIn={record.series.putIn} domain={domain} name="since launch" /> : null}</td>
                  <td className="r ckey"><VsHolding record={record} pct={v.recordPct} /></td>
                  <td className="r"><M>{daysText(Math.max(0, now - v.launchedAt))}</M></td>
                  <td className="r"><M>{usd(v.tvl)}</M></td>
                  <td className="r"><M>{`${v.strategy.config.royaltyE6 / 10_000}%`}</M></td>
                  <td className="mfacts">{`${rank !== null ? `#${rank} · ` : ""}${daysText(Math.max(0, now - v.launchedAt))} live · ${usd(v.tvl)} deposited`}</td>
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
        <table className="stack" style={{ tableLayout: "fixed" }}>
          {colsCreators}
          <thead>
            <tr><th>Creator</th><th>Rank</th><th>Badges</th><th className="r">Strategies</th><th className="r">Earned</th></tr>
          </thead>
          <tbody>
            {creators.map((c) => (
              <tr key={c.address} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/smiths/${c.address}`)}>
                <td className="cname"><div className="cellflex"><Portrait address={c.address} /><Link className="nm nn" href={`/smiths/${c.address}`}>{shortAddress(c.address)}</Link></div></td>
                <td>{c.rank}</td>
                <td><span className="badges" style={{ marginLeft: 0 }}>{smithBadges(c.strategies, now).map((id) => <Emblem key={id} id={id} />)}</span></td>
                <td className="r"><M>{String(c.strategies.length)}</M></td>
                <td className="r ckey"><M>{usd(c.earned, 2)}</M></td>
                <td className="mfacts">{`${c.rank} · ${c.strategies.length} ${c.strategies.length === 1 ? "strategy" : "strategies"}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 style={{ margin: "var(--s5) 0 var(--s3)" }}>Ranks</h2>
        <RankRows />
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

/**
 * Why an unranked strategy has no rank: when it will be ranked, or, once it is old enough and has moved its band, that
 * it has no record to rank by yet. The rank cell shows a dash and gives this on hover, so the column stays figures only.
 */
function unrankedText(v: StrategyView, record: StrategyRecord | undefined, now: number): string {
  const when = rankedText(rankedFrom(v, now));
  if (when) return when;
  return record?.launch ? "Not ranked yet: prices are not available right now" : "Not ranked yet: no one has deposited";
}
