"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { StageCanvas } from "../art";
import { RowPiece, pieceSlot } from "../RowPiece";
import { Spark } from "../DotChart";
import { CreatorCell, Loading, LoadError, M, StateBlock, StrategyName, VsHolding } from "../ui";
import { useStale } from "../Shell";
import { usd } from "@/lib/copy";
import { sparkDomain } from "@/lib/results";
import { useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { daysText } from "@/lib/live-words";
import { displayName, type StrategyView } from "@/lib/stats";

type SortKey = "name" | "tvl" | "vs" | "live" | "cut";

export function Home() {
  const world = useWorld();
  const stale = useStale();
  const router = useRouter();
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "name", dir: 1 });

  const now = world.data?.now ?? 0;
  const rows = useMemo(() => (world.data?.views ?? []).map((v) => ({ v, record: world.data?.records.get(v.id) })), [world.data]);

  const sorted = useMemo(() => {
    const val = (r: (typeof rows)[number]): number | string => {
      switch (sort.k) {
        case "name":
          return displayName(r.v.name).toLowerCase();
        case "tvl":
          return r.v.tvl;
        case "vs":
          return r.v.recordPct ?? -Infinity;
        case "live":
          return now - r.v.launchedAt;
        case "cut":
          return r.v.strategy.config.royaltyE6;
      }
    };
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (typeof x === "string" ? x.localeCompare(y as string) : x === y ? 0 : (x as number) - (y as number)) * sort.dir;
    });
  }, [rows, sort, now]);

  const domain = sparkDomain(rows.map((r) => r.record?.series ?? null));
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
          <Link className="btn primary" style={{ marginTop: "var(--s2)" }} href="/forge">
            Forge a strategy
          </Link>
        }
      />
    );
  else
    body = (
      <>
        <table className="dense stack" style={{ marginTop: "var(--s3)" }}>
          <thead>
            <tr>
              {head("name", "Strategy")}
              <th>Creator</th>
              <th>Since launch</th>
              {head("vs", "vs just holding", "r")}
              {head("live", "Live for", "r")}
              {head("tvl", "Deposited", "r")}
              {head("cut", "Cut", "r")}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ v, record }) => {
              const c = v.strategy.config;
              return (
                <tr
                  key={v.id}
                  className="row2"
                  onMouseEnter={() => setHot(v.id)}
                  onMouseLeave={() => leave(v)}
                  onFocus={() => setHot(v.id)}
                  onBlur={() => leave(v)}
                  onClick={(e) => !(e.target as HTMLElement).closest("a,button") && router.push(`/strategies/${v.id}`)}>
                  <td className="cname">
                    <div className="cellflex" style={{ gap: "var(--s1)" }}>
                      <RowPiece view={v} slot={slot} />
                      <div>
                        <StrategyName view={v} link copyLine badges />
                      </div>
                    </div>
                  </td>
                  <td><CreatorCell address={v.smith} /></td>
                  <td>{record?.series ? <Spark strat={record.series.strat} hold={record.series.hold} putIn={record.series.putIn} domain={domain} name="since launch" /> : null}</td>
                  <td className="r ckey"><VsHolding record={record} pct={v.recordPct} /></td>
                  <td className="r"><M>{daysText(Math.max(0, now - v.launchedAt))}</M></td>
                  <td className="r"><M>{usd(v.tvl)}</M></td>
                  <td className="r"><M>{`${c.royaltyE6 / 10_000}%`}</M></td>
                  <td className="mfacts">{`${daysText(Math.max(0, now - v.launchedAt))} live · ${usd(v.tvl)} deposited · ${c.royaltyE6 / 10_000}% cut`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
              <span className="hide-m"><StageCanvas kind="home" piece={heroPiece} scale={4} stale={stale} strike={strike} /></span>
              <span className="m-only"><StageCanvas kind="phone" piece={heroPiece} scale={2} stale={stale} strike={strike} /></span>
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
