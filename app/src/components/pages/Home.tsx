"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { StageCanvas } from "../art";
import { RowPiece, pieceSlot } from "../RowPiece";
import { Spark } from "../DotChart";
import { BacktestNote, CreatorCell, Loading, LoadError, M, Signed, StateBlock, StrategyName } from "../ui";
import { replayWeekLabel, useStale } from "../Shell";
import { usd } from "@/lib/copy";
import { backtestSummary, exampleSeries, shownChange, shownResult, sparkDomain } from "@/lib/results";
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
  // The anvil shows the strategy under the pointer; left alone, the smith works through every strategy in turn.
  const views = world.data?.views ?? [];
  const [hot, setHot] = useState<number | null>(null);
  // `turn` is a strategy id, so re-sorting the table never swaps the piece under the smith.
  const [turn, setTurn] = useState<number | null>(null);
  const [strike, setStrike] = useState(0);
  const order = useRef<number[]>([]);
  useEffect(() => {
    order.current = sorted.map((r) => r.v.id);
  }, [sorted]);
  useEffect(() => {
    if (hot !== null || views.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      setTurn((cur) => {
        const ids = order.current;
        // nothing chosen yet means the first strategy is on the anvil, so the first tick moves to the second
        return ids[(Math.max(0, ids.indexOf(cur ?? ids[0])) + 1) % ids.length] ?? null;
      });
    }, 4000);
    return () => clearInterval(t);
  }, [hot, views.length]);
  const heroView: StrategyView | undefined = views.find((v) => v.id === (hot ?? turn)) ?? sorted[0]?.v;
  const heroPiece = heroView ? pieceRulesFor(heroView.hallmark, heroView.strategy.config) : null;
  const leave = (v: StrategyView) => {
    setHot(null);
    setTurn(v.id);
  };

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
  const bt = backtestSummary(rows.map((r) => ({ view: r.v, replay: r.rp })));
  const slot = pieceSlot(rows.map((r) => r.v));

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
      />
    );
  else
    body = (
      <>
        <table className="dense" style={{ marginTop: "var(--s3)" }}>
          <thead>
            <tr>
              {head("name", "Strategy")}
              <th>Creator</th>
              <th>{week ? `${week.replace(/ \d{4}$/, "")}` : "Week"}</th>
              {head("tvl", "Deposited", "r")}
              {head("fees7d", "7-day fees", "r")}
              {head("depositors", "Depositors", "r")}
              {head("change", "Your money", "r")}
              {head("result", "vs just holding", "r")}
              {head("cut", "Cut", "r")}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ v, rp: r }) => {
              const res = shownResult(v, r);
              const c = v.strategy.config;
              return (
                <tr
                  key={v.id}
                  className="row2"
                  onMouseEnter={() => setHot(v.id)}
                  onMouseLeave={() => leave(v)}
                  onFocus={() => setHot(v.id)}
                  onBlur={() => leave(v)}
                  onClick={(e) => !(e.target as HTMLElement).closest("a,button") && router.push(`/strategy/${v.id}`)}>
                  <td>
                    <div className="cellflex" style={{ gap: "var(--s1)" }}>
                      <RowPiece view={v} slot={slot} />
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
                    {!bt.all && res?.source === "replay" ? <span className="sub">backtest</span> : null}
                  </td>
                  <td className="r"><M>{`${c.royaltyE6 / 10_000}%`}</M></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {bt.any ? <BacktestNote some={!bt.all} weeks={bt.weeks} span={week} /> : null}
      </>
    );

  return (
    <main id="main">
      <div className="wrap">
        <div className="hero">
          <div>
            <h1 className="display">Earn on your ETH and USDC, with no manager.</h1>
            <p className="catch">An expert sets the rules once and nobody can change them. The expert only earns when you beat just holding.</p>
          </div>
          <div>
            <button className="stagebtn" onClick={() => setStrike((n) => n + 1)} aria-label="Strike the anvil">
              <StageCanvas kind="home" piece={heroPiece} scale={4} stale={stale} strike={strike} />
            </button>
          </div>
        </div>
        <section className="sec" id="strategies">
          {body}
        </section>
      </div>
    </main>
  );
}
