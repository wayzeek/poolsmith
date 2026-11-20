"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useAccount } from "wagmi";
import { ActionPanel } from "./ActionPanel";
import { Hallmark, PieceSprite, Portrait } from "../art";
import { BandDiagram, BandPicture, DotChart } from "../DotChart";
import { BadgeList } from "../Badges";
import { strategyBadges } from "@/lib/badges";
import { AddressLink, Crumb, Fold, Loading, LoadError, M, Row, Signed, SmithLink, Stat, StateBlock, StrategyName } from "../ui";
import { replayWeekLabel } from "../Shell";
import { CUT_RULE, usd } from "@/lib/copy";
import { fmtDay } from "@/lib/format";
import { straightSeries } from "@/lib/dots";
import { agoText, bandPct, cooldownMinutes, kindOf, triggerPct, whyBand } from "@/lib/meta";
import { useDeployment, useEthUsd, useRegistry, useFeedUpdatedAt, usePositions, useReplay, useReplayFor, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { exampleSeries, shownChange, shownResult } from "@/lib/results";
import { bandLabel, bandPrices } from "@/lib/range";
import { fmtPct } from "@/lib/format";

export function StrategyPage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}

function NotFound() {
  return (
    <main id="main">
      <div className="wrap">
        <Crumb href="/">← Strategies</Crumb>
        <StateBlock title="Nothing here" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/">See all strategies</Link>}>
          Wrong link, or never created.
        </StateBlock>
      </div>
    </main>
  );
}

function Inner() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const world = useWorld();
  const id = /^\d+$/.test(params.id) ? Number(params.id) : NaN;
  const view = world.data?.views.find((v) => v.id === id);

  if (!Number.isInteger(id) || id < 1) return <NotFound />;
  if (world.isLoading || (!world.data && !world.isError))
    return (
      <main id="main"><div className="wrap"><Crumb href="/">← Strategies</Crumb><Loading what="strategy" /></div></main>
    );
  if (world.isError || !world.data)
    return (
      <main id="main"><div className="wrap"><Crumb href="/">← Strategies</Crumb><LoadError onRetry={() => void world.refetch()} /></div></main>
    );
  if (!view) return <NotFound />;
  return <Detail view={view} tab={search.get("tab") === "withdraw" ? "withdraw" : "deposit"} />;
}

function Detail({ view, tab }: { view: NonNullable<ReturnType<typeof useWorld>["data"]>["views"][number]; tab: "deposit" | "withdraw" }) {
  const s = view.strategy;
  const c = s.config;
  const { address } = useAccount();
  const reg = useRegistry();
  const original = reg.original(view);
  const { deployment, chainId } = useDeployment();
  const ethUsd = useEthUsd();
  const feed = useFeedUpdatedAt();
  const replay = useReplayFor(c);
  const replayAll = useReplay();
  const positions = usePositions(address);
  const pos = positions.data?.get(view.id) ?? null;
  const price = ethUsd ?? 0;
  const w = bandPct(c);
  const t = triggerPct(c);
  const week = replayAll.data ? replayWeekLabel(replayAll.data.data.times) : "";
  const shown = shownResult(view, replay);
  const change = shownChange(view, replay);
  const kind = kindOf(c);
  const retired = view.status === "retired";
  const lw = 628;
  const feedAge = feed.data ? Math.floor(Date.now() / 1000) - feed.data : null;

  const gapText = (gap: number, base: number) => (Math.abs(gap) < 0.5 ? "Level with holding" : gap > 0 ? `${usd(gap)} behind holding (${((gap / base) * 100).toFixed(1)}%)` : `${usd(-gap)} ahead of holding`);
  let chart: React.ReactNode;
  if (pos) {
    const ser = straightSeries({ putIn: pos.putIn, hold: pos.hold, have: pos.have }, 120);
    chart = (
      <figure className="fig" style={{ margin: 0 }}>
        <DotChart strat={ser.strat} hold={ser.hold} putIn={pos.putIn} name="You" width={lw} />
        <p className="cap"><b>{gapText(pos.hold - pos.have, pos.hold)}</b></p>
        <p className="note">Two points: when you put in, and now.</p>
      </figure>
    );
  } else if (replay) {
    const ex = exampleSeries(replay);
    const hold = ex.hold[ex.hold.length - 1];
    const have = ex.strat[ex.strat.length - 1];
    chart = (
      <figure className="fig" style={{ margin: 0 }}>
        <DotChart {...ex} name="Strategy" width={lw} span={[fmtDay(replay.times[0]), fmtDay(replay.times[replay.times.length - 1])]} />
        <p className="cap"><b>{gapText(hold - have, hold)}</b></p>
        <p className="note">Replay of {week}: a $1,000 example, not live results.</p>
      </figure>
    );
  } else {
    chart = <p className="muted">No record yet. A chart appears after the first week.</p>;
  }

  const replayTag = shown?.source === "replay" ? " (replay)" : "";
  const band = bandPrices(price, c.halfWidth);

  return (
    <main id="main">
      <div className="wrap">
        <div className="cols">
          <div>
            <header className="shead">
              <Hallmark seed={view.hallmark} size={48} />
              <div>
                <h1>
                  <StrategyName view={view} />
                </h1>
                <p className="byline">
                  <span>{kindOf(c)} · by</span>
                  <Portrait address={view.smith} />
                  <SmithLink address={view.smith} />
                </p>
                {original ? (
                  <p className="muted">
                    Copy of <Link className="link" href={`/strategy/${original.id}`}>#{original.id}</Link>
                  </p>
                ) : view.strategy.isCopy ? (
                  <p className="muted">A copy of an earlier strategy</p>
                ) : null}
                <p style={{ marginTop: 4 }}><BadgeList ids={strategyBadges(view)} /></p>
              </div>
              <PieceSprite piece={pieceRulesFor(view.hallmark, c)} />
            </header>
            {retired ? <p className="callout" style={{ marginBottom: "var(--s3)" }}>Closed to new deposits. Withdrawals still work.</p> : null}
            <p className="note cap6">This strategy</p>
            <div className="strip strip6">
              <Stat label={`Change${replayTag}`}><Signed value={change?.pct ?? null} /></Stat>
              <Stat label={`vs holding${replayTag}`} big><Signed value={shown?.pct ?? null} /></Stat>
              <Stat label="Deposited"><M>{usd(view.tvl)}</M></Stat>
              <Stat label="7-day fees"><M>{usd(view.fees7d)}</M></Stat>
              <Stat label="Depositors"><M>{String(view.depositors)}</M></Stat>
              <Stat label="Cut"><M>{`${fmtPct(c.royaltyE6 / 10_000)}%`}</M></Stat>
            </div>
            <div style={{ marginTop: "var(--s4)" }}>{chart}</div>
            {pos ? (
              <section className="sec">
                <h2>Your money</h2>
                <div className="strip" style={{ marginTop: "var(--s3)" }}>
                  <Stat label="Put in"><M>{pos.putInKnown ? usd(pos.putIn) : "—"}</M></Stat>
                  <Stat label="Value"><M>{usd(pos.have)}</M></Stat>
                  <Stat label="Change"><Signed value={pos.changePct} /></Stat>
                  <Stat label="vs holding"><Signed value={pos.resultPct} /></Stat>
                  <Stat label="Cut now"><M>{usd(pos.cutNow, 2)}</M></Stat>
                </div>
              </section>
            ) : null}
            <section className="sec">
              <h2>Rules</h2>
              {replayAll.data ? <BandPicture prices={replayAll.data.data.oracle.map((v) => v / 1e8)} today={price} halfWidth={c.halfWidth} width={lw} /> : <BandDiagram w={w} t={t} price={price} width={lw} halfWidth={c.halfWidth} />}
              <div className="rows" style={{ marginTop: "var(--s2)" }}>
                <Row k="Band"><M>{`${usd(band.low)} to ${usd(band.high)}`}</M> <span className="note">{bandLabel(c.halfWidth)}</span></Row>
                <Row k="Move back at">{`${fmtPct(t)}% off centre`}</Row>
                <Row k="Wait">{`${cooldownMinutes(c.cooldown)} minutes`}</Row>
                <Row k="Moves per day">{`${c.maxRebalancesPerDay} at most`}</Row>
                <Row k="Safety share">{`${fmtPct(c.floorShareE6 / 10_000)}% across all prices`}</Row>
              </div>
              <Fold summary="Why these rules">
                {`The band is where money earns fees, set by ${whyBand(replay?.name)}. Moving back re-centres it on the price. The spread keeps the pool working when ETH leaves the band. Rules are fixed for good: a fix would be a new strategy you choose to move to.`}
              </Fold>
            </section>
            <section className="sec">
              <h2>Costs</h2>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="Creator's cut"><M>{`${fmtPct(c.royaltyE6 / 10_000)}% of gains`}</M></Row>
                <Row k="Gas share"><M>{`${fmtPct(c.keeperShareE6 / 10_000)}% of fees`}</M></Row>
                <Row k="Poolsmith fee">None</Row>
                <Row k="Exit">Any time</Row>
                <Row k="Risk">{kind === "Active" ? "Falls behind faster when ETH moves a lot" : kind === "Calm" ? "Earns fewer fees, copes better" : "In between"}</Row>
              </div>
              <Fold summary="How the cut works">{CUT_RULE}</Fold>
            </section>
            <section className="sec">
              <h2>Contracts</h2>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="Hallmark"><Hallmark seed={view.hallmark} size={24} /></Row>
                {deployment ? <Row k="Vault"><AddressLink address={deployment.vault} chainId={chainId} /></Row> : null}
                {deployment ? <Row k="Hook"><AddressLink address={deployment.hook} chainId={chainId} /></Row> : null}
                <Row k="Creator"><SmithLink address={view.smith} /></Row>
                <Row k="Price feed">{`${chainId === 31337 ? "Local mock" : "Chainlink ETH/USD"}${feedAge !== null ? `, updated ${agoText(feedAge)} ago` : ""}. It updates about hourly, or when ETH moves 0.5%.`}</Row>
                <Row k="Created">{`${fmtDay(Number(s.forgedAt))} ${new Date(Number(s.forgedAt) * 1000).getUTCFullYear()}`}</Row>
                <Row k="Audit">Not audited</Row>
              </div>
              <Fold summary="What is a hallmark">A stamp made from a strategy&apos;s exact rules. Nobody can change a strategy or upgrade the contracts, the creator included. A fix would be a new version.</Fold>
            </section>
          </div>
          <aside className="aside" id="panel" aria-label="Deposit or withdraw">
            <ActionPanel key={`${view.id}-${tab}`} view={view} initialTab={tab} />
          </aside>
        </div>
      </div>
    </main>
  );
}
