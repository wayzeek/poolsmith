"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BadgeShelf } from "../Badges";
import { BandPicture, DotChart } from "../DotChart";
import { Row, Signed, Stat } from "../ui";
import { Hallmark, HowSceneCanvas } from "../art";
import { replayWeekLabel } from "../Shell";
import { BADGES } from "@/lib/badges";
import { usd } from "@/lib/copy";
import { fmtDay, fmtPct } from "@/lib/format";
import { cooldownMinutes } from "@/lib/meta";
import { useEthUsd, useReplay } from "@/lib/hooks";
import { exampleSeries } from "@/lib/results";
import { bandLabel, bandPrices } from "@/lib/range";
import { PRESETS } from "@/lib/rules-form";
import { ticksToPct } from "@/lib/rules";
import { replayFor } from "@/lib/replay-match";
import { MIN_RECORD_WEEKS } from "@/lib/stats";

const SECTIONS = [
  { id: "where", label: "Where your money goes" },
  { id: "result", label: "Did it work?" },
  { id: "paid", label: "When the creator is paid" },
  { id: "rules", label: "The rules" },
  { id: "locked", label: "What can't change" },
  { id: "risks", label: "Risks" },
  { id: "hallmarks", label: "Hallmarks and copies" },
  { id: "leaderboard", label: "Leaderboard" },
];

export function How() {
  const replay = useReplay();
  const ethUsd = useEthUsd() ?? 0;
  const [active, setActive] = useState(SECTIONS[0].id);
  const [ahead, setAhead] = useState(true);
  const a = PRESETS.active.config;
  const data = replay.data;
  const rp = data ? replayFor(a, data.data, data.settings) : null;
  const ex = rp ? exampleSeries(rp) : null;
  const week = data ? replayWeekLabel(data.data.times) : "";
  const band = bandPrices(ethUsd, a.halfWidth);

  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter(Boolean) as HTMLElement[];
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
        if (vis) setActive(vis.target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    els.forEach((e) => obs.observe(e));
    return () => obs.disconnect();
  }, []);

  return (
    <main id="main">
      <div className="wrap">
        <h1>How it works</h1>
        <div className="scene">
          <HowSceneCanvas ahead={ahead} />
          <div className="captions">
            <span>The rules are forged once</span>
            <span>Your money earns trading fees</span>
            <span>The smith is paid only if you&apos;re ahead</span>
          </div>
          <div className="quick" role="group" aria-label="Show ahead or behind" style={{ justifyContent: "flex-end" }}>
            <button type="button" aria-pressed={ahead} onClick={() => setAhead(true)}>Ahead</button>
            <button type="button" aria-pressed={!ahead} onClick={() => setAhead(false)}>Behind</button>
          </div>
        </div>
        <div className="howgrid">
          <nav className="toc" aria-label="Contents">
            {SECTIONS.map((s) => (
              <a key={s.id} href={`#${s.id}`} aria-current={active === s.id ? "true" : undefined}>
                {s.label}
              </a>
            ))}
          </nav>
          <div className="howbody">
            <section id="where">
              <h2>Where your money goes</h2>
              <p>You hand ETH and USDC to a strategy. It puts them in a trading pool and earns a share of swap fees. Withdraw any time.</p>
              {ethUsd > 0 ? (
                <div className="visual">
                  {data ? <BandPicture prices={data.data.oracle.map((v) => v / 1e8)} today={ethUsd} halfWidth={a.halfWidth} width={520} /> : null}
                  <p className="note">Money earns while ETH stays inside the band. Active: {bandLabel(a.halfWidth)}.</p>
                </div>
              ) : null}
            </section>
            <section id="result">
              <h2>Did it work?</h2>
              <p>Compare with doing nothing. {rp ? `$1,000 on ${fmtDay(rp.times[0])}, replayed over the week:` : ""}</p>
              {ex && rp ? (
                <div className="visual">
                  <DotChart {...ex} name="Strategy" width={520} span={[fmtDay(rp.times[0]), fmtDay(rp.times[rp.times.length - 1])]} />
                  <div className="strip strip3" style={{ marginTop: "var(--s2)" }}>
                    <Stat label="Change"><Signed value={rp.changePct} /></Stat>
                    <Stat label="vs holding"><Signed value={rp.resultPct} /></Stat>
                  </div>
                  <p className="note">Replay of {week}, not live results.</p>
                </div>
              ) : null}
            </section>
            <section id="paid">
              <h2>When the creator is paid</h2>
              <p>Only from your gain over holding, when you withdraw, after any earlier shortfall is made back.</p>
              <table className="mini">
                <thead><tr><th>You withdraw</th><th className="r">Counts as gain</th><th className="r">Creator gets</th></tr></thead>
                <tbody>
                  <tr><td>$50 behind holding</td><td className="r"><span className="n">$0</span></td><td className="r"><span className="n">$0</span></td></tr>
                  <tr><td>Later, $100 ahead</td><td className="r"><span className="n">$50</span></td><td className="r"><span className="n">$10</span></td></tr>
                </tbody>
              </table>
              <p className="note">With a 20% cut. The first $50 of the $100 only makes back the shortfall.</p>
            </section>
            <section id="rules">
              <h2>The rules</h2>
              <p>A creator sets seven rules once. Shown here with Active&apos;s values.</p>
              <h3 className="grp">Where it earns</h3>
              <div className="rows">
                <Row k="Band">{ethUsd > 0 ? <span className="n">{`${usd(band.low)} to ${usd(band.high)}`}</span> : null} <span className="note">{bandLabel(a.halfWidth)}</span></Row>
                <Row k="Safety share"><span className="n">{`${fmtPct(a.floorShareE6 / 10_000)}%`}</span> <span className="note">kept at every price</span></Row>
              </div>
              <h3 className="grp">How it moves</h3>
              <div className="rows">
                <Row k="Move back at"><span className="n">{`${fmtPct(ticksToPct(a.trigger))}%`}</span> <span className="note">off centre</span></Row>
                <Row k="Wait"><span className="n">{`${cooldownMinutes(a.cooldown)} min`}</span> <span className="note">between moves</span></Row>
                <Row k="Moves per day"><span className="n">{a.maxRebalancesPerDay}</span> <span className="note">at most</span></Row>
              </div>
              <h3 className="grp">Who&apos;s paid</h3>
              <div className="rows">
                <Row k="Gas share"><span className="n">{`${fmtPct(a.keeperShareE6 / 10_000)}%`}</span> <span className="note">of fees, to whoever moves it</span></Row>
                <Row k="Creator's cut"><span className="n">{`${fmtPct(a.royaltyE6 / 10_000)}%`}</span> <span className="note">of your gain over holding</span></Row>
              </div>
            </section>
            <section id="locked">
              <h2>What can&apos;t change</h2>
              <p>Rules and code are locked when a strategy is forged. A creator can only stop new deposits, and you can always withdraw.</p>
            </section>
            <section id="risks">
              <h2>Risks</h2>
              <ul className="risks">
                <li>You can end up behind holding. {rp ? (rp.resultPct < 0 ? <>Active did, <Signed value={rp.resultPct} /> in the replay.</> : <>Active was <Signed value={rp.resultPct} /> in the replay, but it can happen.</>) : null}</li>
                <li>A stale price feed pauses deposits and moves. Withdrawals still work.</li>
                <li>The contracts are tested, not audited, and can&apos;t be upgraded.</li>
              </ul>
            </section>
            <section id="hallmarks">
              <h2>Hallmarks and copies</h2>
              <div className="cellflex" style={{ gap: "var(--s2)", alignItems: "center" }}>
                <Hallmark seed="poolsmith-how-it-works" size={40} />
                <p>A hallmark is a stamp made from a strategy&apos;s exact rules. A copy of the same rules is marked as one.</p>
              </div>
              <div style={{ marginTop: "var(--s3)" }} />
              <BadgeShelf earned={BADGES.map((b) => b.id)} />
            </section>
            <section id="leaderboard">
              <h2>Leaderboard</h2>
              <p>Ranked by vs holding once a strategy has {MIN_RECORD_WEEKS} weeks of record. One week can be luck.</p>
              <p style={{ marginTop: "var(--s3)", display: "flex", gap: "var(--s3)", alignItems: "center" }}>
                <Link className="btn primary" href="/">Choose a strategy</Link>
                <Link className="link" href="/leaderboard">See the leaderboard</Link>
              </p>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
