"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Hallmark, StageCanvas } from "../art";
import { Spark } from "../DotChart";
import { CreatorCell, Loading, LoadError, M, Signed, StateBlock, StrategyName } from "../ui";
import { replayWeekLabel, useStale } from "../Shell";
import { usd } from "@/lib/copy";
import { exampleSeries, shownChange, shownResult, sparkDomain } from "@/lib/results";
import { replayFor } from "@/lib/replay-match";
import { useReplay, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { displayName, type StrategyView } from "@/lib/stats";

type SortKey = "name" | "tvl" | "fees7d" | "depositors" | "result" | "change" | "cut";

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
          return displayName(r.v.name).toLowerCase();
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
        case "change":
          return shownChange(r.v, r.rp)?.pct ?? -Infinity;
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
            Forge a strategy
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
              <th>{week ? `${week.replace(/ \d{4}$/, "")}` : "Week"}</th>
              {head("tvl", "Deposited", "r")}
              {head("fees7d", "7-day fees", "r")}
              {head("depositors", "Depositors", "r")}
              {head("change", "Change", "r")}
              {head("result", "vs holding", "r")}
              {head("cut", "Cut", "r")}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ v, rp: r }) => {
              const res = shownResult(v, r);
              const c = v.strategy.config;
              return (
                <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a,button") && router.push(`/strategy/${v.id}`)}>
                  <td>
                    <div className="cellflex" style={{ gap: "var(--s1)" }}>
                      <Hallmark seed={v.hallmark} size={24} />
                      <div>
                        <StrategyName view={v} link copyLine badges />
                      </div>
                    </div>
                  </td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>{r ? <Spark {...exampleSeries(r)} domain={domain} name="week" /> : <span className="note">—</span>}</td>
                  <td className="r"><M>{usd(v.tvl)}</M></td>
                  <td className="r"><M>{usd(v.fees7d)}</M></td>
                  <td className="r"><M>{String(v.depositors)}</M></td>
                  <td className="r"><Signed value={shownChange(v, r)?.pct ?? null} /></td>
                  <td className="r">
                    <Signed value={res?.pct ?? null} />
                    {res?.source === "replay" ? <span className="inl">replay</span> : null}
                  </td>
                  <td className="r"><M>{`${c.royaltyE6 / 10_000}%`}</M></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {week && matched.length > 0 ? (
          <p className="note" style={{ marginTop: "var(--s2)" }}>
            Change is what your money did. vs holding compares it with just keeping the tokens. Blue: strategy. Grey: holding. Replay of {week}, when ETH {move < 0 ? "fell" : "rose"} {Math.abs(move).toFixed(1)}%.
          </p>
        ) : null}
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
            <p className="muted">Swap fees go to everyone in the pool.</p>
          </div>
          <div>
            <h3>The catch</h3>
            <p className="muted">You could end up with less than if you'd just kept your ETH and USDC.</p>
          </div>
          <div>
            <h3>Why it&apos;s fair</h3>
            <p className="muted">Creators are paid only if you end up ahead.</p>
          </div>
        </div>
        <section className="sec" id="strategies">
          {body}
        </section>
      </div>
    </main>
  );
}
