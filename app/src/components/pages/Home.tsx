"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Hallmark, StageCanvas } from "../art";
import { Spark } from "../DotChart";
import { CreatorCell, Loading, LoadError, M, StateBlock } from "../ui";
import { replayWeekLabel, useStale } from "../Shell";
import { HALLMARK_GLOSS, num, sgn } from "@/lib/copy";
import { exampleSeries, shownResult, sparkDomain } from "@/lib/results";
import { replayFor } from "@/lib/replay-match";
import { useReplay, useWorld } from "@/lib/hooks";
import { kindOf, shortOf } from "@/lib/meta";
import { pieceRulesFor } from "@/lib/art/pieces";
import type { StrategyView } from "@/lib/stats";

type SortKey = "name" | "tvl" | "fees7d" | "depositors" | "result" | "cut";

export function Home() {
  const world = useWorld();
  const replay = useReplay();
  const stale = useStale();
  const router = useRouter();
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "name", dir: 1 });

  const rows = useMemo(() => {
    const data = replay.data;
    return (world.data?.views ?? []).map((v) => ({ v, rp: data ? replayFor(v.strategy.config, data.data, data.settings) : null }));
  }, [world.data, replay.data]);

  const sorted = useMemo(() => {
    const val = (r: (typeof rows)[number]): number | string => {
      switch (sort.k) {
        case "name":
          return r.v.name;
        case "tvl":
          return r.v.tvl;
        case "fees7d":
          return r.v.fees7d;
        case "depositors":
          return r.v.depositors;
        case "cut":
          return r.v.strategy.config.royaltyE6;
        case "result":
          return shownResult(r.v, r.rp)?.pct ?? -Infinity;
      }
    };
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (typeof x === "string" ? x.localeCompare(y as string) : x === y ? 0 : (x as number) - (y as number)) * sort.dir;
    });
  }, [rows, sort]);

  const domain = sparkDomain(rows.map((r) => r.rp));
  const heroView: StrategyView | undefined = [...(world.data?.views ?? [])].sort((a, b) => a.strategy.config.halfWidth - b.strategy.config.halfWidth)[0];
  const heroPiece = heroView ? pieceRulesFor(heroView.hallmark, heroView.strategy.config) : null;

  const head = (k: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort.k === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
      <button className="sort" onClick={() => setSort(sort.k === k ? { k, dir: (-sort.dir) as 1 | -1 } : { k, dir: k === "name" ? 1 : -1 })}>
        {label}
        <span className="arr" aria-hidden="true">
          {sort.k === k ? (sort.dir > 0 ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );

  const rp = replay.data;
  const week = rp ? replayWeekLabel(rp.data.times) : null;
  const matched = rows.filter((r) => r.rp);
  const move = rp ? (rp.data.oracle[rp.data.oracle.length - 1] / rp.data.oracle[0] - 1) * 100 : 0;
  const allBehind = matched.length > 0 && matched.every((r) => (r.rp as { resultPct: number }).resultPct < 0);

  let body;
  if (world.isLoading || (!world.data && !world.isError)) body = <Loading what="strategies" />;
  else if (world.isError || !world.data) body = <LoadError onRetry={() => void world.refetch()} />;
  else if (world.data.views.length === 0)
    body = (
      <StateBlock
        title="No strategies yet"
        art
        action={
          <Link className="btn primary" style={{ marginTop: "var(--s2)" }} href="/create">
            Create a strategy
          </Link>
        }
      >
        Nobody has created a strategy on this pool. You can be the first.
      </StateBlock>
    );
  else
    body = (
      <>
        <table style={{ marginTop: "var(--s3)" }}>
          <thead>
            <tr>
              {head("name", "Strategy")}
              <th>Creator</th>
              <th>{week ? `${week.replace(/ \d{4}$/, "")}` : "Replayed week"}</th>
              {head("tvl", "TVL, $", "r")}
              {head("fees7d", "Fees, 7 days, $", "r")}
              {head("depositors", "Depositors", "r")}
              {head("result", "Result vs holding, %", "r")}
              {head("cut", "Creator's cut, %", "r")}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ v, rp: r }) => {
              const res = shownResult(v, r);
              const c = v.strategy.config;
              return (
                <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a,button") && router.push(`/strategy/${v.id}`)}>
                  <td>
                    <div className="cellflex">
                      <Hallmark seed={v.hallmark} size={32} />
                      <div>
                        <Link className="nm" href={`/strategy/${v.id}`}>
                          {v.name}
                        </Link>
                        <span className="sub" style={{ maxWidth: 360 }}>
                          {kindOf(c)}: {shortOf(c)}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>{r ? <Spark {...exampleSeries(r)} domain={domain} name="week" /> : <span className="note">—</span>}</td>
                  <td className="r"><M>{num(v.tvl)}</M></td>
                  <td className="r"><M>{num(v.fees7d)}</M></td>
                  <td className="r"><M>{String(v.depositors)}</M></td>
                  <td className="r">
                    {res ? <M>{sgn(res.pct)}</M> : "—"}
                    {res?.source === "replay" ? <span className="sub">replayed week</span> : null}
                  </td>
                  <td className="r"><M>{String(c.royaltyE6 / 10_000)}</M></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="note" style={{ marginTop: "var(--s2)", maxWidth: 680 }}>
          {week && matched.length > 0
            ? `Replay of ${week}, when ETH ${move < 0 ? "fell" : "rose"} ${Math.abs(move).toFixed(1)}%. ${allBehind ? (matched.length === 2 ? "Both ended" : "All ended") + " behind holding. " : ""}In each small chart the blue dots are the strategy and the grey dots are holding. `
            : ""}
          The stamp beside each name is its hallmark. {HALLMARK_GLOSS}
        </p>
      </>
    );

  return (
    <main id="main">
      <div className="wrap">
        <div className="hero">
          <h1 className="display">Put ETH and USDC to work under rules nobody can change.</h1>
          <StageCanvas kind="home" piece={heroPiece} scale={4} stale={stale} />
        </div>
        <div className="intro">
          <div>
            <h3>How you earn</h3>
            <p className="muted">Swappers pay fees to everyone whose tokens are in the trading pool, you included. Withdraw whenever you like.</p>
          </div>
          <div>
            <h3>The catch</h3>
            <p className="muted">If ETH moves a lot, you can end up with less than if you had simply kept your tokens.</p>
          </div>
          <div>
            <h3>Why it&apos;s fair</h3>
            <p className="muted">The creator of a strategy is paid only if you end up ahead of holding.</p>
          </div>
        </div>
        <section className="sec" id="strategies">
          <h2>Strategies</h2>
          {body}
        </section>
      </div>
    </main>
  );
}
