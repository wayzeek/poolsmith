"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, type ReactNode } from "react";
import { useWallet } from "@/lib/wallet";
import { ActionPanel } from "./ActionPanel";
import { Hallmark, PieceSprite, Portrait } from "../art";
import { Tip } from "../Tip";
import { BandDiagram, BandPicture, DotChart } from "../DotChart";
import { BadgeList } from "../Badges";
import { ReplayWeeks } from "../ReplayWeeks";
import { Moves } from "../Moves";
import { strategyBadges } from "@/lib/badges";
import { AddressLink, Fold, Loading, LoadError, M, Row, Signed, SmithLink, Stat, StateBlock, StrategyName } from "../ui";
import { CUT_RULE, usd } from "@/lib/copy";
import { cooldownText, fmtDay } from "@/lib/format";
import { EXPLAIN } from "@/lib/explain";
import { agoText, bandPct, kindOf, styleLine, triggerPct, whyBand } from "@/lib/meta";
import { fallingWeeks } from "@/lib/market";
import { useDeployment, useEthUsd, useRegistry, useFeedUpdatedAt, usePositions, useRecord, useReplay, useReplayFor, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import type { StrategyRecord } from "@/lib/world";
import { comparedText, ledgerSentence, liveForText, NO_DEPOSIT, NO_PRICE, shownLedger, signedUsd } from "@/lib/live-words";
import { rankedFrom } from "@/lib/stats";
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
        <StateBlock title="Nothing here" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/">See all strategies</Link>} />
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
      <main id="main"><div className="wrap"><Loading what="strategy" /></div></main>
    );
  if (world.isError || !world.data)
    return (
      <main id="main"><div className="wrap"><LoadError onRetry={() => void world.refetch()} /></div></main>
    );
  if (!view) return <NotFound />;
  return <Detail view={view} now={world.data.now} tab={search.get("tab") === "withdraw" ? "withdraw" : "deposit"} />;
}

function Detail({ view, now, tab }: { view: NonNullable<ReturnType<typeof useWorld>["data"]>["views"][number]; now: number; tab: "deposit" | "withdraw" }) {
  const s = view.strategy;
  const c = s.config;
  const { address } = useWallet();
  const reg = useRegistry();
  const title = reg.name(view);
  // The server only knows the id; the name comes from the vault's events, so the tab picks it up once they load.
  useEffect(() => {
    document.title = `${title} · Poolsmith`;
  }, [title]);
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
  const record = useRecord(view.id);
  const falling = replay && replayAll.data?.data.summary ? fallingWeeks(replayAll.data.data.summary, replay.name) : [];
  const retired = view.status === "retired";
  const lw = 628;
  const feedAge = feed.data ? Math.floor(Date.now() / 1000) - feed.data : null;

  // The world clock can sit a little behind a fresh deposit's block time, so the age never goes below zero.
  const age = Math.max(0, now - view.launchedAt);
  const compared = comparedText(rankedFrom(view, now));
  const ageLine = `${liveForText(Number.isFinite(age) ? age : 0)}${compared ? `. ${compared}` : ""}`;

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
                <p style={{ marginTop: 4 }}><BadgeList ids={strategyBadges(view, now)} /></p>
              </div>
              <Tip className="piecetip" focusable label="This strategy's piece" text="This strategy's piece, forged from its rules: the longer it is, the wider the band; the thicker, the bigger the safety share. The rest comes from its hallmark.">
                <PieceSprite piece={pieceRulesFor(view.hallmark, c)} />
              </Tip>
            </header>
            <p className="styleline">{styleLine(c)}</p>
            {retired ? <p className="callout" style={{ marginBottom: "var(--s3)" }}>Closed to new deposits. Withdrawals still work.</p> : null}
            <p className="muted" style={{ marginBottom: "var(--s3)" }}>{ageLine}</p>
            <LiveLedger record={record} depositors={view.depositors} now={now} width={lw} />
            <div className="strip" style={{ marginTop: "var(--s3)" }}>
              <Stat label="Deposited"><M>{usd(view.tvl)}</M></Stat>
              <Stat label="Depositors"><M>{String(view.depositors)}</M></Stat>
              <Stat label="Cut"><M>{`${fmtPct(c.royaltyE6 / 10_000)}%`}</M></Stat>
            </div>
            {pos ? (
              <section className="sec">
                <h2>Your position</h2>
                <div className="strip" style={{ marginTop: "var(--s3)" }}>
                  <Stat label="Put in">{pos.putInKnown ? <M>{usd(pos.putIn)}</M> : <span className="muted">Not known</span>}</Stat>
                  <Stat label="Worth now"><M>{usd(pos.have)}</M></Stat>
                  <Stat label="Your money"><Signed value={pos.changePct} /></Stat>
                  <Stat label="vs just holding"><Signed value={pos.resultPct} /></Stat>
                  <Stat label="Cut now"><M>{usd(pos.cutNow, 2)}</M></Stat>
                </div>
              </section>
            ) : null}
            <section className="sec">
              <h2>Tried on real past prices</h2>
              {replay && replay.weeks.length > 0 ? (
                <>
                  <p className="muted" style={{ margin: "4px 0 var(--s3)" }}>
                    {`These exact rules, run through every real ETH/USDC trade on Uniswap mainnet from ${fmtDay(replay.times[0])} to ${fmtDay(replay.times[replay.times.length - 1])}. A test, not a record.`}
                  </p>
                  <ReplayWeeks replay={replay} falling={falling} />
                </>
              ) : (
                <p className="muted" style={{ marginTop: "var(--s2)" }}>No test on past prices exists for these exact rules.</p>
              )}
            </section>
            <section className="sec">
              <h2>Rules</h2>
              {replayAll.data ? <BandPicture prices={replayAll.data.data.oracle.map((v) => v / 1e8)} today={price} halfWidth={c.halfWidth} width={lw} /> : <BandDiagram w={w} t={t} price={price} width={lw} halfWidth={c.halfWidth} />}
              <div className="rows" style={{ marginTop: "var(--s2)" }}>
                <Row k={<RuleName text={EXPLAIN.band()}>Band</RuleName>}><M>{`${usd(band.low)} to ${usd(band.high)}`}</M> <span className="note">{bandLabel(c.halfWidth)}</span></Row>
                <Row k={<RuleName text={EXPLAIN.trigger(t)}>Moves back when</RuleName>}>{`ETH is ${fmtPct(t)}% from the middle of the band`}</Row>
                <Row k={<RuleName text={EXPLAIN.wait(c.cooldown / 60)}>Wait between moves</RuleName>}>{`${cooldownText(c.cooldown)} at least`}</Row>
                <Row k={<RuleName text={EXPLAIN.moves(c.maxRebalancesPerDay)}>Moves per day</RuleName>}>{`${c.maxRebalancesPerDay} at most`}</Row>
                <Row k={<RuleName text={EXPLAIN.safety(c.floorShareE6 / 10_000)}>Safety share</RuleName>}>{`${fmtPct(c.floorShareE6 / 10_000)}% of the money, spread over every price`}</Row>
              </div>
              <Fold summary="Why these rules">
                {`The band is where money earns fees, set by ${whyBand(replay?.name)}. Moving it back puts it around the price again. The spread keeps the pool working when ETH leaves the band. Rules are fixed for good: a fix would be a new strategy you choose to move to.`}
              </Fold>
            </section>
            <Moves id={view.id} trigger={fmtPct(t)} />
            <section className="sec">
              <h2>Costs</h2>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k={<RuleName text={EXPLAIN.cut(c.royaltyE6 / 10_000, false)}>Creator&apos;s cut</RuleName>}><M>{`${fmtPct(c.royaltyE6 / 10_000)}% of your gain over holding`}</M></Row>
                <Row k={<RuleName text={EXPLAIN.gas(c.keeperShareE6 / 10_000)}>Gas budget</RuleName>}><M>{`${fmtPct(c.keeperShareE6 / 10_000)}% of fees, to repay whoever moves the band`}</M></Row>
                <Row k="Poolsmith fee">None</Row>
                <Row k="Exit">Any time</Row>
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

/**
 * The live record per $1,000 put in at launch: the four figures, the strategy against holding since launch, and where
 * the difference came from. Before the record exists, one line says why.
 */
function LiveLedger({ record, depositors, now, width }: { record: StrategyRecord | undefined; depositors: number; now: number; width: number }) {
  let body: ReactNode;
  if (!record?.launch) body = <p className="muted">{`${NO_DEPOSIT}.`}</p>;
  // The vault keeps a sliver of locked shares for good, so the supply never reaches zero: count the holders instead.
  else if (depositors === 0) body = <p className="muted">Everyone has withdrawn.</p>;
  else if (!record.ledger || !record.series) body = <p className="muted">{`${NO_PRICE}.`}</p>;
  else {
    const { series, launch } = record;
    const l = shownLedger(record.ledger);
    body = (
      <>
        <div className="strip ledgerstrip" style={{ marginTop: "var(--s3)" }}>
          <Stat label="It would be worth"><M>{usd(l.worth)}</M></Stat>
          <Stat label={<Tip focusable text={HOLDING}><span className="rulename">Just holding</span></Tip>}><M>{usd(l.hold)}</M></Stat>
          <Stat label="Difference"><span className={`n ${l.diff < 0 ? "down" : l.diff > 0 ? "up" : ""}`}>{signedUsd(l.diff)}</span></Stat>
          <Stat label="Fees earned"><M>{usd(l.fees)}</M></Stat>
        </div>
        <figure className="fig" style={{ margin: "var(--s3) 0 0" }}>
          <DotChart strat={series.strat} hold={series.hold} putIn={series.putIn} name="Strategy" width={width} span={[fmtDay(launch.time), fmtDay(now)]} />
        </figure>
        <p className="note">{ledgerSentence(l)}</p>
        {l.diff < 0 ? <p className="note">Behind holding. Anyone behind holding pays the creator nothing.</p> : null}
      </>
    );
  }
  return (
    <section>
      <h2>If you had put in $1,000 at launch</h2>
      {body}
    </section>
  );
}

const HOLDING =
  "Compared with simply keeping what went in. For a deposit in one token, that is the mix of ETH and USDC it was swapped into.";

/** A rule's name that explains the rule on hover and keyboard focus. */
function RuleName({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tip focusable text={text}>
      <span className="rulename">{children}</span>
    </Tip>
  );
}
