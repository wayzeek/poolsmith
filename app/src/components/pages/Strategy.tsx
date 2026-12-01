"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useWidth } from "@/lib/use-width";
import { useWallet } from "@/lib/wallet";
import { ActionPanel } from "./ActionPanel";
import { Hallmark, PieceSprite, Portrait } from "../art";
import { Tip } from "../Tip";
import { BandDiagram, BandHistory, DotChart, type BandSpan } from "../DotChart";
import { ReplayWeeks } from "../ReplayWeeks";
import { Moves } from "../Moves";
import { BadgeEmblems } from "../Badges";
import { strategyBadges } from "@/lib/badges";
import { AddressLink, Loading, LoadError, M, Missing, Row, Signed, SmithLink, Stat, StrategyName } from "../ui";
import { CUT_RULE, usd } from "@/lib/copy";
import { cooldownText, fmtDay } from "@/lib/format";
import { EXPLAIN } from "@/lib/explain";
import { agoText, bandPct, kindOf, styleLine, triggerPct } from "@/lib/meta";
import { fallingWeeks } from "@/lib/market";
import { useDeployment, useEthUsd, useMarket, useRegistry, useFeedUpdatedAt, useMoves, usePositions, useRecord, useReplay, useReplayFor, useWorld } from "@/lib/hooks";
import { PoolActivity, PoolStatsRow } from "../PoolActivity";
import { PoolDepth } from "../PoolDepth";
import { toMove } from "@/lib/moves";
import { ethUsd as usdPerWei } from "@/lib/position";
import type { RebalanceLog } from "@/lib/chain-data";
import { pieceRulesFor } from "@/lib/art/pieces";
import type { StrategyRecord } from "@/lib/world";
import { daysText, ledgerSentence, NO_DEPOSIT, NO_PRICE, shownLedger, signedUsd } from "@/lib/live-words";
import { rankedFrom, rankStrategies } from "@/lib/stats";
import { bandPrices, sidePct } from "@/lib/range";
import { fmtPct } from "@/lib/format";

export function StrategyPage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}

function NotAStrategy() {
  return (
    <Missing title="That isn't a strategy number" back={{ href: "/", label: "See all strategies" }}>
      Strategies are numbered from 1, like /strategies/1.
    </Missing>
  );
}

/** A number past the last strategy: nobody has forged it yet, so it could be yours. */
function NotForgedYet({ id, count }: { id: number; count: number }) {
  return (
    <Missing title={`Strategy #${id} hasn't been forged yet`} back={{ href: "/", label: "See all strategies" }} also={{ href: "/forge", label: "Forge a strategy" }}>
      {count === 0 ? "No strategy has been forged yet. The first one could be yours." : `There ${count === 1 ? "is 1 strategy" : `are ${count} strategies`} so far. The next one could be yours.`}
    </Missing>
  );
}

function Inner() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const world = useWorld();
  const id = /^\d+$/.test(params.id) ? Number(params.id) : NaN;
  const view = world.data?.views.find((v) => v.id === id);

  if (!Number.isInteger(id) || id < 1) return <NotAStrategy />;
  if (world.isLoading || (!world.data && !world.isError))
    return (
      <main id="main"><div className="wrap"><Loading what="strategy" /></div></main>
    );
  if (world.isError || !world.data)
    return (
      <main id="main"><div className="wrap"><LoadError onRetry={() => void world.refetch()} /></div></main>
    );
  if (!view) return <NotForgedYet id={id} count={world.data.views.length} />;
  // ?tab=activity opens the pool's activity; ?panel=withdraw opens the withdraw side (?tab=withdraw is the older link).
  const page = search.get("tab") === "activity" ? "activity" : "overview";
  const panel = search.get("panel") === "withdraw" || search.get("tab") === "withdraw" ? "withdraw" : "deposit";
  return <Detail view={view} now={world.data.now} tab={panel} page={page} rebalances={world.data.rebalances} worldPrices={world.data.prices} />;
}

function Detail({ view, now, tab, page, rebalances, worldPrices }: { view: NonNullable<ReturnType<typeof useWorld>["data"]>["views"][number]; now: number; tab: "deposit" | "withdraw"; page: "overview" | "activity"; rebalances: RebalanceLog[]; worldPrices: { time: number; price: number }[] }) {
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
  const colsRef = useRef<HTMLDivElement>(null);
  const colsW = useWidth(colsRef);
  // Charts draw at the column's real width: 628 on a desktop, the screen's width on a phone.
  const lw = colsW ? Math.min(628, colsW) : 628;
  const feedAge = feed.data ? Math.floor(Date.now() / 1000) - feed.data : null;

  // The world clock can sit a little behind a fresh deposit's block time, so the age never goes below zero.
  const age = Math.max(0, now - view.launchedAt);
  const allViews = useWorld().data?.views ?? [view];
  const marketData = useMarket().data;
  // The pool's own price, or null when the pool could not be read (the market then falls back to Chainlink's, which
  // must not be shown as the pool's).
  const poolUsd = marketData && marketData.hasOracle && marketData.poolGap !== null ? usdPerWei(marketData.sqrtPool * marketData.sqrtPool) : null;
  const rank = rankStrategies(allViews, now).find((r) => r.view.id === view.id)?.rank ?? null;
  const from = rankedFrom(view, now);
  const rankedValue = rank !== null ? `#${rank}` : from ? ("date" in from ? `From ${fmtDay(from.date)}` : "After its first move") : "Not yet";

  // The band as it sits onchain: the latest move's, or before any move one centred on today's price.
  const latestMove = useMoves(view.id).data?.[0];
  const band = latestMove ? { low: latestMove.low, high: latestMove.high } : bandPrices(price, c.halfWidth);

  return (
    <main id="main" className="hasbar">
      <div className="wrap">
        <div className="cols scols" ref={colsRef}>
          <div className="smain">
            <header className="shead early">
              <Hallmark seed={view.hallmark} size={48} />
              <div>
                <div className="nameline">
                  <h1>
                    <StrategyName view={view} id />
                  </h1>
                  <BadgeEmblems ids={strategyBadges(view, now)} focusable size={32} />
                </div>
                <p className="byline">
                  <span>{kindOf(c)} · by</span>
                  <Portrait address={view.smith} />
                  <SmithLink address={view.smith} />
                </p>
                {original ? (
                  <p className="muted">
                    Copy of <Link className="link" href={`/strategies/${original.id}`}>#{original.id}</Link>
                  </p>
                ) : view.strategy.isCopy ? (
                  <p className="muted">A copy of an earlier strategy</p>
                ) : null}
              </div>
              <Tip className="piecetip" focusable label="This strategy's piece" text="This strategy's piece, forged from its rules: the longer it is, the wider the band; the thicker, the bigger the safety share. The rest comes from its hallmark.">
                <PieceSprite piece={pieceRulesFor(view.hallmark, c)} />
              </Tip>
            </header>
            <nav className="tabs pagetabs early" aria-label="Strategy">
              <Link href={`/strategies/${view.id}`} aria-current={page === "overview" ? "page" : undefined} scroll={false}>Overview</Link>
              <Link href={`/strategies/${view.id}?tab=activity`} aria-current={page === "activity" ? "page" : undefined} scroll={false}>Pool activity</Link>
            </nav>
            {page === "activity" ? (
              <>
                <div className="early"><PoolStatsRow pool={poolUsd} oracle={price} tvl={allViews.reduce((n, x) => n + x.tvl, 0)} /></div>
                <PoolActivity strategyId={view.id} name={reg.name(view)} />
              </>
            ) : (
              <>
              <p className="styleline early">{styleLine(c)}</p>
              {retired ? <p className="callout early" style={{ marginBottom: "var(--s3)" }}>Closed to new deposits. Withdrawals still work.</p> : null}
              <div className="strip bare facts early">
                <Stat label="Live for"><M>{daysText(Number.isFinite(age) ? age : 0)}</M></Stat>
                <Stat label={<Tip focusable text="Strategies are ranked against each other once they have been live a week and their band has moved at least once."><span className="rulename">Ranked</span></Tip>}><M>{rankedValue}</M></Stat>
                <Stat label="Deposited"><M>{usd(view.tvl)}</M></Stat>
                <Stat label="Depositors"><M>{String(view.depositors)}</M></Stat>
                <Stat label="Creator's cut"><M>{`${fmtPct(c.royaltyE6 / 10_000)}%`}</M></Stat>
              </div>
              <LiveLedger record={record} depositors={view.depositors} now={now} width={lw} />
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
              {replay && replay.weeks.length > 0 ? (
                <section className="sec">
                  <h2>Tried on real past prices</h2>
                  <p className="say" style={{ marginBottom: "var(--s3)" }}>
                    {`These exact rules, run through every real ETH/USDC trade on Uniswap mainnet from ${fmtDay(replay.times[0])} to ${fmtDay(replay.times[replay.times.length - 1])}. A test, not a record.`}
                  </p>
                  <ReplayWeeks replay={replay} falling={falling} />
                </section>
              ) : null}
              <section className="sec">
                <h2>Rules</h2>
                <RulesChart view={view} record={record} rebalances={rebalances} prices={worldPrices} now={now} price={price} w={w} t={t} width={lw} />
                <div className="rows" style={{ marginTop: "var(--s2)" }}>
                  <Row k={<RuleName text={EXPLAIN.band()}>Band now</RuleName>}><M>{`${usd(band.low)} to ${usd(band.high)}`}</M></Row>
                  <Row k="Band width">{widthText(c.halfWidth)}</Row>
                  <Row k={<RuleName text={EXPLAIN.trigger(t)}>Moves back when</RuleName>}>{`ETH is ${fmtPct(t)}% from the middle of the band`}</Row>
                  <Row k={<RuleName text={EXPLAIN.wait(c.cooldown / 60)}>Wait between moves</RuleName>}>{`${cooldownText(c.cooldown)} at least`}</Row>
                  <Row k={<RuleName text={EXPLAIN.moves(c.maxRebalancesPerDay)}>Moves per day</RuleName>}>{`${c.maxRebalancesPerDay} at most`}</Row>
                  <Row k={<RuleName text={EXPLAIN.safety(c.floorShareE6 / 10_000)}>Safety share</RuleName>}>{`${fmtPct(c.floorShareE6 / 10_000)}% of the money, spread over every price`}</Row>
                </div>
              </section>
              <Moves id={view.id} trigger={fmtPct(t)} />
              <section className="sec">
                <h2>Costs</h2>
                <table className="costs">
                  <thead><tr><th>Cost</th><th className="r">How much</th><th>Paid when</th></tr></thead>
                  <tbody>
                    <tr><td><RuleName text={EXPLAIN.cut(c.royaltyE6 / 10_000, false)}>Creator&apos;s cut</RuleName></td><td className="r"><M>{`${fmtPct(c.royaltyE6 / 10_000)}%`}</M> of your gain</td><td>You withdraw ahead of holding</td></tr>
                    <tr><td><RuleName text={EXPLAIN.gas(c.keeperShareE6 / 10_000)}>Gas budget</RuleName></td><td className="r"><M>{`${fmtPct(c.keeperShareE6 / 10_000)}%`}</M> of fees</td><td>The band moves</td></tr>
                    <tr><td>Poolsmith fee</td><td className="r">None</td><td></td></tr>
                    <tr><td>Withdrawing</td><td className="r">Free</td><td>Any time</td></tr>
                  </tbody>
                </table>
                <p className="say">{CUT_RULE}</p>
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
                </div>
              </section>
              </>
            )}
          </div>
          {page === "activity" ? (
            <aside className="aside poolaside" aria-label="The pool by price">
              <PoolDepth view={view} views={allViews} pool={poolUsd} oracle={price} width={colsW && colsW < 900 ? lw : 380} />
              <div className="hide-m" id="panel" style={{ marginTop: "var(--s4)" }}>
                <ActionPanel key={`${view.id}-${tab}`} view={view} initialTab={tab} />
              </div>
            </aside>
          ) : (
            <aside className="aside" id="panel" aria-label="Deposit or withdraw">
              <ActionPanel key={`${view.id}-${tab}`} view={view} initialTab={tab} />
            </aside>
          )}
        </div>
        <PhoneBar id={view.id} held={!!pos} />
      </div>
    </main>
  );
}

/**
 * The live record per $1,000 put in at launch: the four figures, the strategy against holding since launch, and where
 * the difference came from. Before the record exists, one line says why.
 */
/**
 * On a phone, the action stays in reach: Deposit always, Withdraw once this wallet holds a position. Both open the
 * panel, which sits right after the record.
 */
function PhoneBar({ id, held }: { id: number; held: boolean }) {
  const router = useRouter();
  const go = (tab: "deposit" | "withdraw") => {
    // The panel lives on the overview, so this also leaves the activity tab.
    router.replace(`/strategies/${id}${tab === "withdraw" ? "?panel=withdraw" : ""}`, { scroll: false });
    requestAnimationFrame(() => document.getElementById("panel")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  return (
    <div className="phonebar m-only">
      <button className="btn primary" onClick={() => go("deposit")}>Deposit</button>
      {held ? <button className="link" onClick={() => go("withdraw")}>Withdraw</button> : null}
    </div>
  );
}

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
        <p className="say">{`${ledgerSentence(l)}${l.diff < 0 ? " Anyone behind holding pays the creator nothing." : ""}`}</p>
      </>
    );
  }
  return (
    <section className="early">
      <h2>If you had put in $1,000 at launch</h2>
      {body}
    </section>
  );
}

/**
 * The band over the strategy's life: its first band from the forge, then each move, against ETH's observed prices
 * (launch, hourly snapshots, each move's centre, today). Before the first deposit there is no launch to start from, so
 * the plain band picture stands in.
 */
function RulesChart({ view, record, rebalances, prices, now, price, w, t, width }: { view: { id: number }; record: StrategyRecord | undefined; rebalances: RebalanceLog[]; prices: { time: number; price: number }[]; now: number; price: number; w: number; t: number | null; width: number }) {
  const moves = useMoves(view.id);
  const launch = record?.launch;
  if (!launch || !(price > 0) || !moves.data) return <BandDiagram w={w} t={t} price={price} width={width} />;
  const mine = rebalances
    .filter((l) => l.strategyId === view.id)
    .sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
  const shown = [...moves.data].filter((m) => m.time !== null).sort((a, b) => a.time! - b.time!);
  // The list holds only the latest moves: when older ones exist, the chart starts at the oldest move it can place.
  const movedCount = mine.filter((l, i) => i > 0 && (l.baseLower !== mine[i - 1].baseLower || l.baseUpper !== mine[i - 1].baseUpper)).length;
  const complete = mine.length > 0 && shown.length === movedCount;
  const first = complete ? toMove(mine[0], launch.time, false) : null;
  const bands: BandSpan[] = [
    ...(first ? [{ from: launch.time, low: first.low, high: first.high }] : []),
    ...shown.map((m) => ({ from: m.time!, low: m.low, high: m.high })),
  ];
  if (bands.length === 0) return <BandDiagram w={w} t={t} price={price} width={width} />;
  const start = bands[0].from;
  const observed = [
    ...(first ? [{ time: launch.time, price: usdPerWei(launch.price) }] : []),
    ...shown.map((m) => ({ time: m.time!, price: Math.sqrt(m.low * m.high) })),
    ...prices,
  ].sort((a, b) => a.time - b.time);
  return <BandHistory prices={observed} bands={bands} moves={shown.map((m) => m.time!)} start={start} end={now} today={price} width={width} fmtDay={fmtDay} />;
}

/** The band's width in words: one figure when both sides round the same, otherwise below and above. */
function widthText(halfWidth: number): string {
  const { down, up } = sidePct(halfWidth);
  const d = fmtPct(down);
  const u = fmtPct(up);
  return d === u ? `${u}% either side of the middle` : `${d}% below and ${u}% above the middle`;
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
