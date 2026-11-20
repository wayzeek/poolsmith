"use client";

import Link from "next/link";
import { Hallmark } from "../art";
import { BandDiagram, DotChart } from "../DotChart";
import { Row } from "../ui";
import { replayWeekLabel } from "../Shell";
import { AUDIT, CUT_RULE, usd } from "@/lib/copy";
import { fmtDay, fmtPct } from "@/lib/format";
import { useEthUsd, useReplay } from "@/lib/hooks";
import { exampleSeries } from "@/lib/results";
import { PRESETS } from "@/lib/rules-form";
import { ticksToPct } from "@/lib/rules";
import { replayFor, type ReplaySummary } from "@/lib/replay-match";

const Sec = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <section className="sec">
    <h2>{t}</h2>
    <div className="prose" style={{ marginTop: "var(--s2)" }}>{children}</div>
  </section>
);

export function How() {
  const replay = useReplay();
  const ethUsd = useEthUsd() ?? 0;
  const a = PRESETS.active.config;
  const w = ticksToPct(a.halfWidth);
  const data = replay.data;
  const rp: ReplaySummary | null = data ? replayFor(PRESETS.active.config, data.data, data.settings) : null;
  const ex = rp ? exampleSeries(rp) : null;
  const week = data ? replayWeekLabel(data.data.times) : "";
  const move = rp ? (rp.endPrice / rp.startPrice - 1) * 100 : 0;
  const seedHallmark = "poolsmith-how-it-works";

  return (
    <main id="main">
      <div className="wrap">
        <h1>How it works</h1>
        <p className="muted" style={{ marginTop: "var(--s1)" }}>The full picture, in plain words.</p>
        <Sec t="What you do when you deposit">
          <p>You hand ETH and USDC to a strategy. They go into a trading pool, a shared stock of tokens that other people swap against. Each swap pays a small fee, shared among everyone whose tokens are in the pool, you included. That is how you earn. You stay the owner and can take your money out at any time.</p>
        </Sec>
        <section className="sec">
          <h2>The seven rules a creator sets</h2>
          <p className="muted prose" style={{ margin: "var(--s1) 0 var(--s3)" }}>The creator is the person who makes a strategy (also called a smith). They choose seven rules once.</p>
          <div className="rows" style={{ maxWidth: 628 }}>
            <Row k="Price band">The stretch of prices around today&apos;s where your money earns fees.</Row>
            <Row k="Moves back to the price">How far ETH can drift from the middle of the band before the strategy re-centres on the current price.</Row>
            <Row k="Wait between moves">The shortest gap after one move before the next.</Row>
            <Row k="Most moves in a day">A hard daily limit, however much the price moves.</Row>
            <Row k="Spread across all prices">A share never confined to the band, so the pool never has a gap.</Row>
            <Row k="Share of fees for gas">Pays back whoever triggers a move (anyone can, usually a bot), so the cost never comes out of deposits.</Row>
            <Row k="The creator's cut">The percentage of your gain over holding that the creator is paid, as set out in part 5.</Row>
          </div>
          {ethUsd > 0 ? (
            <div style={{ maxWidth: 628, marginTop: "var(--s4)" }}>
              <BandDiagram w={w} t={ticksToPct(a.trigger)} price={ethUsd} width={628} />
              <p className="note">{PRESETS.active.from}&apos;s band: ±{fmtPct(w)}% around the ETH price. The lines mark where it moves back.</p>
            </div>
          ) : null}
        </section>
        <Sec t="Why nobody can change the rules">
          <p>Once a strategy is created, its rules and the code that runs them are locked. Nobody can edit, pause or upgrade it: not the creator and not Poolsmith. What you read before depositing is what you get for as long as you stay.</p>
          <p>A creator can do one thing afterwards: stop new deposits. People already in can always withdraw. To change rules, a creator makes a new strategy with an empty record. If a fix to the code were ever needed, it would be a new version that you choose to move to.</p>
        </Sec>
        <section className="sec">
          <h2>Result compared with simply holding</h2>
          <p className="muted prose" style={{ margin: "var(--s1) 0 var(--s3)" }}>
            What matters is not how much you made, but how it compares with doing nothing.
            {rp ? ` Say you put in $1,000 on ${fmtDay(rp.times[0])}, and ETH ${move < 0 ? "fell" : "rose"} ${Math.abs(move).toFixed(1)}% over the week.` : ""}
          </p>
          {ex && rp ? (
            <figure className="fig" style={{ margin: 0 }}>
              <DotChart {...ex} name={rp.name} span={[fmtDay(rp.times[0]), fmtDay(rp.times[rp.times.length - 1])]} />
              <p className="cap">
                {ex.hold[ex.hold.length - 1] > ex.strat[ex.strat.length - 1] ? (
                  <b>{`${usd(ex.hold[ex.hold.length - 1] - ex.strat[ex.strat.length - 1])} behind holding.`} The creator is paid nothing from this.</b>
                ) : (
                  <b>{`${usd(ex.strat[ex.strat.length - 1] - ex.hold[ex.hold.length - 1])} ahead of holding.`}</b>
                )}
              </p>
              <p className="note" style={{ marginTop: "var(--s1)" }}>
                Replay of {week}, not live results: put in about {(500 / rp.startPrice).toFixed(3)} ETH and {usd(500)} USDC, ETH at {usd(rp.startPrice)}, ending the week at {usd(rp.endPrice)}.
              </p>
            </figure>
          ) : (
            <p className="muted prose">A strategy ahead of holding ends with more than the same tokens kept in your wallet; one behind it ends with less.</p>
          )}
        </section>
        <Sec t="When the creator gets paid">
          <p>{CUT_RULE}</p>
          <p>Example with a 20% cut: you withdraw once at $50 behind holding, and later at $100 ahead. The first time pays nothing. The second counts only $50 of net gain, because the first $50 had to be made back, so the creator gets $10.</p>
        </Sec>
        <Sec t="The risks">
          <p><b>You can end up behind holding.</b> {rp && rp.resultPct < 0 ? "Both demo strategies did in the replayed week, because" : "That happens when ETH falls, because"} as ETH falls a strategy like this ends up with more ETH and less USDC. A narrow band earns more fees but suffers more when ETH moves a lot; a wide one is calmer.</p>
          <p><b>If the ETH price source is out of date,</b> strategies stop moving and new deposits pause. Withdrawals still work.</p>
          <p><b>The code.</b> Creators don&apos;t write code: a strategy is only settings on Poolsmith&apos;s shared contracts, so a creator can&apos;t ship a buggy or malicious strategy. {AUDIT} They can&apos;t be upgraded. If a problem were found, a fix would ship as a new version you can move to, and withdrawals always work.</p>
        </Sec>
        <Sec t="Hallmarks and copies">
          <div className="cellflex" style={{ alignItems: "flex-start", gap: "var(--s3)" }}>
            <Hallmark seed={seedHallmark} size={56} />
            <p>Every strategy carries a hallmark, a stamp made from its exact rules. The same rules always give the same stamp. Anyone may create a strategy with the same rules, but it is marked as a copy. The stamp shows which strategy registered those rules first, so a record can&apos;t be borrowed.</p>
          </div>
        </Sec>
        <Sec t="Rankings">
          <p>Strategies and creators are measured by result compared with holding, after fees. A strategy needs at least 3 weeks of record before it is ranked: one week can be luck, such as a good run in the price, and three is the minimum for a record to say something about the rules. A creator&apos;s rank comes only from those records.</p>
          <p><Link className="link" href="/rankings">See the rankings</Link></p>
        </Sec>
        <p style={{ marginTop: "var(--s5)" }}><Link className="btn primary" href="/">Choose a strategy</Link></p>
      </div>
    </main>
  );
}
