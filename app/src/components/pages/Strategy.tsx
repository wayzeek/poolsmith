"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useAccount } from "wagmi";
import { ActionPanel } from "./ActionPanel";
import { Hallmark, PieceSprite, Portrait } from "../art";
import { BandDiagram, DotChart } from "../DotChart";
import { AddressLink, Crumb, Fold, Loading, LoadError, M, Row, SmithLink, Stat, StateBlock } from "../ui";
import { replayWeekLabel } from "../Shell";
import { CUT_RULE, perDay, sgn, usd } from "@/lib/copy";
import { fmtDay } from "@/lib/format";
import { straightSeries } from "@/lib/dots";
import { agoText, bandPct, cooldownMinutes, kindOf, triggerPct, whyBand } from "@/lib/meta";
import { useDeployment, useEthUsd, useRegistry, useFeedUpdatedAt, usePositions, useReplay, useReplayFor, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { exampleSeries, shownResult } from "@/lib/results";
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
        <StateBlock title="Nothing at this address" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/">See all strategies</Link>}>
          The link may be wrong, or the strategy was never created.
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
  const narrow = kindOf(c) === "Narrow";
  const retired = view.status === "retired";
  const lw = 628;
  const feedAge = feed.data ? Math.floor(Date.now() / 1000) - feed.data : null;
  const startPrice = replay?.startPrice ?? 0;
  const half = 500;

  let chart: React.ReactNode;
  if (pos) {
    const ser = straightSeries({ putIn: pos.putIn, hold: pos.hold, have: pos.have }, 120);
    const gap = pos.hold - pos.have;
    const level = Math.abs(gap) < 0.5;
    chart = (
      <figure className="fig" style={{ margin: 0 }}>
        <DotChart strat={ser.strat} hold={ser.hold} putIn={pos.putIn} name={reg.label(view)} width={lw} />
        <p className="cap">
          {level ? (
            <b>Level with holding.</b>
          ) : gap > 0 ? (
            <b>{`${usd(gap)} (${((gap / pos.hold) * 100).toFixed(1)}%) behind holding.`} The creator is paid nothing from this.</b>
          ) : (
            <b>{`${usd(-gap)} ahead of holding.`}</b>
          )}
        </p>
        <p className="note" style={{ marginTop: "var(--s1)" }}>Your position: the two ends are real, what you put in and what it is worth now, joined by straight lines. The vault keeps no history in between.</p>
      </figure>
    );
  } else if (replay) {
    const ex = exampleSeries(replay);
    const hold = ex.hold[ex.hold.length - 1];
    const have = ex.strat[ex.strat.length - 1];
    const gap = hold - have;
    chart = (
      <figure className="fig" style={{ margin: 0 }}>
        <DotChart {...ex} name={reg.label(view)} width={lw} span={[fmtDay(replay.times[0]), fmtDay(replay.times[replay.times.length - 1])]} />
        <p className="cap">
          {gap > 0 ? (
            <b>{`${usd(gap)} (${((gap / hold) * 100).toFixed(1)}%) behind holding.`} The creator is paid nothing from this.</b>
          ) : (
            <b>{`${usd(-gap)} ahead of holding.`}</b>
          )}
        </p>
        <p className="note" style={{ marginTop: "var(--s1)" }}>
          Replay of {week}, not live results: a $1,000 example, about {(half / startPrice).toFixed(3)} ETH and {usd(half)} USDC at the start, ETH at {usd(startPrice)}, ending the week at {usd(replay.endPrice)}. The line follows the replay hour by hour.
        </p>
      </figure>
    );
  } else {
    chart = <p className="muted">No record yet. The result vs holding appears here after the first week.</p>;
  }

  const resultLabel = shown?.source === "replay" ? "Result vs holding, replayed week" : "Result vs holding";

  return (
    <main id="main">
      <div className="wrap">
        <div className="cols">
          <div>
            <header className="shead">
              <Hallmark seed={view.hallmark} size={56} />
              <div>
                <h1>{reg.label(view)}</h1>
                <p className="muted" style={{ marginTop: 4 }}>{kindOf(c)}. Immutable: nobody can change it.</p>
                <p className="muted" style={{ marginTop: 4 }}>
                  {original ? (
                    <>
                      A copy: these exact rules were first registered as <Link className="link" href={`/strategy/${original.id}`}>{original.label}</Link> (strategy {original.id}).
                    </>
                  ) : view.strategy.isCopy ? (
                    "A copy of an earlier strategy."
                  ) : (
                    "First to register these rules."
                  )}
                </p>

              </div>
              <PieceSprite piece={pieceRulesFor(view.hallmark, c)} />
            </header>
            <p className="byline">
                  <span>Created by</span>
                  <Portrait address={view.smith} />
                  <span><SmithLink address={view.smith} />, the creator (also called a smith).</span>
                </p>
            {retired ? <p className="callout" style={{ marginBottom: "var(--s3)" }}>The creator stopped new deposits. Everyone already in can still withdraw.</p> : null}
            <div className="strip">
              <Stat label={resultLabel} big>{shown ? <M>{`${sgn(shown.pct)}%`}</M> : "—"}</Stat>
              <Stat label="TVL"><M>{usd(view.tvl)}</M></Stat>
              <Stat label="Fees, 7 days"><M>{usd(view.fees7d)}</M></Stat>
              <Stat label="Depositors"><M>{String(view.depositors)}</M></Stat>
              <Stat label="Creator's cut"><M>{`${fmtPct(c.royaltyE6 / 10_000)}%`}</M></Stat>
            </div>
            <div style={{ marginTop: "var(--s4)" }}>{chart}</div>
            {pos ? (
              <section className="sec">
                <h2>Your position</h2>
                <div className="strip" style={{ marginTop: "var(--s3)" }}>
                  <Stat label="You deposited"><M>{usd(pos.putIn)}</M></Stat>
                  <Stat label="Value now"><M>{usd(pos.have)}</M></Stat>
                  <Stat label="Holding would be"><M>{usd(pos.hold)}</M></Stat>
                  <Stat label="Your result vs holding"><M>{pos.resultPct === null ? "—" : `${sgn(pos.resultPct)}%`}</M></Stat>
                  <Stat label="Creator's cut now"><M>{usd(pos.cutNow, 2)}</M></Stat>
                </div>
                <p className="note" style={{ marginTop: "var(--s2)" }}>
                  {pos.have <= pos.hold ? "You are not ahead of holding, so the creator's cut is zero." : `You are ahead of holding, so the creator would take ${fmtPct(c.royaltyE6 / 10_000)}% of the gain on what you withdraw.`}
                </p>
              </section>
            ) : null}
            <section className="sec">
              <h2>Rules</h2>
              <p className="muted" style={{ margin: "var(--s1) 0 var(--s3)", maxWidth: 560 }}>Fixed for good. A fix would be a new version you choose to move to.</p>
              <BandDiagram w={w} t={t} price={price} width={lw} />
              <div className="rows">
                <Row k="Price band" note={`Where your money earns fees. The band is ${whyBand(replay?.name)}.`}>
                  <M>{`±${fmtPct(w)}%, ${usd(price * (1 - w / 100))} to ${usd(price * (1 + w / 100))}`}</M>
                </Row>
                <Row k="Moves back to the price" note="The strategy then re-centres the band on the current price.">
                  {`when ETH is ${fmtPct(t)}% off centre`}
                </Row>
                <Row k="How often" note="Stops a jumpy price making it churn.">
                  {`${perDay(c.maxRebalancesPerDay)}, ${cooldownMinutes(c.cooldown)} minutes apart or more`}
                </Row>
                <Row k="Spread across all prices" note="Keeps the pool working when ETH leaves the band.">
                  <M>{`${fmtPct(c.floorShareE6 / 10_000)}% of the money`}</M>
                </Row>
              </div>
            </section>
            <section className="sec">
              <h2>Costs and risk</h2>
              <div style={{ marginTop: "var(--s3)" }}>
                <div className="rows">
                  <Row k="Creator's cut" note="Nothing while you are behind."><M>{`${fmtPct(c.royaltyE6 / 10_000)}% of your gain over holding`}</M></Row>
                  <Row k="Share of fees for gas" note="Pays whoever triggers a move (usually a bot) for its gas."><M>{`${fmtPct(c.keeperShareE6 / 10_000)}% of fees`}</M></Row>
                  <Row k="Deposit and withdraw" note="Your wallet shows the network fee first.">No Poolsmith fee</Row>
                  <Row k="Risk" note="As ETH falls, a strategy like this ends up with more ETH and less USDC.">
                    {narrow ? "Falls behind faster when ETH moves a lot" : "Copes better when ETH moves a lot, earns fewer fees"}
                  </Row>
                  <Row k="Getting out" note="Even if the ETH price source is out of date or the creator stops new deposits.">Any time, all or part</Row>
                </div>
                <Fold summary="How the creator's cut works">{CUT_RULE}</Fold>
              </div>
            </section>
            <section className="sec">
              <h2>Contracts</h2>
              <div style={{ marginTop: "var(--s3)" }} className="rows">
                <Row k="Immutable" note="Nobody can change this strategy's rules or code, the creator included. The hallmark is a stamp of its exact rules: the same rules always give the same stamp.">
                  <span className="cellflex" style={{ gap: "var(--s1)" }}><Hallmark seed={view.hallmark} size={24} /><span>Hallmark</span></span>
                </Row>
                {deployment ? <Row k="Vault" note="Holds every strategy's money."><AddressLink address={deployment.vault} chainId={chainId} /></Row> : null}
                {deployment ? <Row k="Hook" note="Sets the pool's trading fees."><AddressLink address={deployment.hook} chainId={chainId} /></Row> : null}
                <Row k="Creator"><SmithLink address={view.smith} /></Row>
                <Row k="Price source">
                  {chainId === 31337 ? "ETH/USD feed (local mock)" : "Chainlink ETH/USD"}
                  {feedAge !== null ? `, updated ${agoText(feedAge)} ago` : ""}
                </Row>
                <Row k="Created">{fmtDay(Number(s.forgedAt))} {new Date(Number(s.forgedAt) * 1000).getUTCFullYear()}</Row>
                <Row k="Audit" note="The contracts cannot be upgraded. A fix would be a new version you choose to move to.">Tested, not audited</Row>
              </div>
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
