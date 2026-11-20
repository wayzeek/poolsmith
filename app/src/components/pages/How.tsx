"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BadgeShelf } from "../Badges";
import { BandPicture, DotChart } from "../DotChart";
import { ReplayWeeks } from "../ReplayWeeks";
import { Row, Signed } from "../ui";
import { Hallmark, HowSceneCanvas } from "../art";
import { RankRows } from "../RankRows";
import { replayWeekLabel } from "../Shell";
import { BADGES } from "@/lib/badges";
import { usd } from "@/lib/copy";
import { fmtDay, fmtPct } from "@/lib/format";
import { cooldownText } from "@/lib/format";
import { useEthUsd, useReplay } from "@/lib/hooks";
import { exampleSeries } from "@/lib/results";
import { bandLabel, bandPrices, vsHoldingAfterMove } from "@/lib/range";
import { PRESETS, type PresetKey } from "@/lib/rules-form";

const BEHIND_PRESETS: PresetKey[] = ["active", "balanced", "calm"];
import { ticksToPct } from "@/lib/rules";
import { replayFor } from "@/lib/replay-match";
import { MIN_RECORD_WEEKS } from "@/lib/stats";

const SECTIONS = [
  { id: "where", label: "Where your money goes" },
  { id: "band", label: "How a band earns" },
  { id: "behind", label: "Why you can trail holding" },
  { id: "moves", label: "Moving the band" },
  { id: "fees", label: "Swap fees" },
  { id: "price", label: "The price feed" },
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
              <p>You hand ETH and USDC to a strategy. It puts them in a Uniswap pool where traders swap ETH for USDC and back, and every swap pays a fee. Your share of those fees is what you earn. Withdraw any time after the block you deposited in, and you get ETH and USDC back.</p>
            </section>
            <section id="band">
              <h2>How a band earns</h2>
              <p>A strategy doesn&apos;t spread your money over every possible price. It puts most of it in a band around today&apos;s price. While ETH trades inside the band, each swap uses your money and pays you. Outside it, your money sits as one token and earns nothing until the band is moved.</p>
              {ethUsd > 0 && data ? (
                <div className="visual">
                  <BandPicture prices={data.data.oracle.map((v) => v / 1e8)} today={ethUsd} halfWidth={a.halfWidth} width={520} />
                  <p className="note">The Active band, {bandLabel(a.halfWidth)}, over the replayed weeks.</p>
                </div>
              ) : null}
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="Narrow band">Earns more per dollar while ETH is inside, but ETH leaves it sooner.</Row>
                <Row k="Wide band">Earns less per dollar, and ETH stays inside longer.</Row>
                <Row k="Safety share">A slice spread over every price. It always earns a little and keeps the pool from ever being empty.</Row>
              </div>
            </section>
            <section id="behind">
              <h2>Why you can trail holding</h2>
              <p>To let traders swap, the band sells ETH as the price rises and buys ETH as it falls. So after a big move either way you hold less of whatever went up than if you&apos;d kept your coins. Fees have to make up the gap. Narrow bands earn more fees but lose more for the same move.</p>
              <table className="weeks" style={{ marginTop: "var(--s3)" }}>
                <thead>
                  <tr>
                    <th>ETH moves</th>
                    {BEHIND_PRESETS.map((k) => <th key={k} className="r">{PRESETS[k].from}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[-10, -2.4, 2.4, 10].map((m) => (
                    <tr key={m}>
                      <td><span className="n">{`${m > 0 ? "+" : "−"}${fmtPct(Math.abs(m))}%`}</span></td>
                      {BEHIND_PRESETS.map((k) => <td key={k} className="r"><Signed value={vsHoldingAfterMove(PRESETS[k].config.halfWidth, m)} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">Each band against just holding, before fees, with the band left where it was. 2.4% is about one day of ETH movement.</p>
            </section>
            <section id="moves">
              <h2>Moving the band</h2>
              <p>When ETH drifts far enough from the band&apos;s centre, the band is moved back around the price. Moving it doesn&apos;t undo the gap above: it locks it in, and the strategy starts earning again.</p>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="Who moves it">Anyone can. Poolsmith runs a bot that does.</Row>
                <Row k="When">ETH is past the strategy&apos;s &quot;move back at&quot; point, the wait since the last move is over, and today&apos;s moves are under the daily limit.</Row>
                <Row k="Safety checks">Chainlink&apos;s price is fresh, and the pool&apos;s price is close to it. Otherwise the move is refused, so a pushed price can&apos;t trigger one.</Row>
                <Row k="What happens">The band is lifted and put back around the price. Nothing is swapped: the token left over waits just beside the price and fills as traders swap. The safety share never moves.</Row>
                <Row k="Gas">Paid back to whoever moved it, and only when the band actually moves, from the strategy&apos;s gas budget: a slice of its fees that its depositors share. Never from the money in the band.</Row>
              </div>
            </section>
            <section id="fees">
              <h2>Swap fees</h2>
              <p>All strategies share one Uniswap v4 pool. Its hook belongs to Poolsmith: only Poolsmith can add money to the pool, nobody can inflate fees by donating, and the fee on every swap is set by Uniswap Labs&apos; VolatilePair fee engine.</p>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="Quiet market"><span className="n">0.0195%</span> each way <span className="note">0.039% between buying and selling</span></Row>
                <Row k="After a move">The fee leans toward one side, up to <span className="n">0.0347%</span>, then settles back.</Row>
                <Row k="Arbitrage">After the price jumps, trades in the next block that push it back pay an extra fee of half the jump. Much of what an arbitrage bot would make goes to depositors instead.</Row>
                <Row k="Within a block">The fee rises the further the price is pushed.</Row>
              </div>
              <p className="note">Set once when the hook was deployed, scaled for Unichain&apos;s 1 second blocks from Uniswap&apos;s own settings.</p>
            </section>
            <section id="price">
              <h2>The price feed</h2>
              <p>Moving the band and the creator&apos;s cut use Chainlink&apos;s ETH/USD and USDC/USD prices. Your share of a strategy never does: deposits and withdrawals are in ETH and USDC, so a wrong price can&apos;t shrink what you own.</p>
              <div className="rows" style={{ marginTop: "var(--s3)" }}>
                <Row k="If it goes stale">Band moves and new strategies pause, and this app holds new deposits until the feed updates. Withdrawals keep working. The cut uses the last good price for up to one more day, then is waived.</Row>
              </div>
            </section>
            <section id="result">
              <h2>Did it work?</h2>
              <p>Compare with doing nothing. {rp ? `$1,000 on ${fmtDay(rp.times[0])}, replayed:` : ""}</p>
              {ex && rp ? (
                <div className="visual">
                  <DotChart {...ex} name="Strategy" width={520} span={[fmtDay(rp.times[0]), fmtDay(rp.times[rp.times.length - 1])]} />
                  <ReplayWeeks replay={rp} />
                  <p className="note">Replay of {week}.</p>
                </div>
              ) : null}
            </section>
            <section id="paid">
              <h2>When the creator is paid</h2>
              <p>Only from your gain over holding, when you withdraw, after any earlier shortfall is made back.</p>
              <table className="weeks">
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
              <h3 className="grp">Where it earns</h3>
              <div className="rows">
                <Row k="Band">{ethUsd > 0 ? <span className="n">{`${usd(band.low)} to ${usd(band.high)}`}</span> : null} <span className="note">{bandLabel(a.halfWidth)}</span></Row>
                <Row k="Safety share"><span className="n">{`${fmtPct(a.floorShareE6 / 10_000)}%`}</span> <span className="note">kept at every price</span></Row>
              </div>
              <h3 className="grp">How it moves</h3>
              <div className="rows">
                <Row k="Move back at"><span className="n">{`${fmtPct(ticksToPct(a.trigger))}%`}</span> <span className="note">off centre</span></Row>
                <Row k="Wait"><span className="n">{cooldownText(a.cooldown)}</span> <span className="note">between moves</span></Row>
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
                <li>A stale price feed pauses band moves, so a strategy can sit outside its band and earn nothing until the feed is back. Withdrawals still work.</li>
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
              <p>Ranked by vs just holding once a strategy has {MIN_RECORD_WEEKS} weeks of record. One week can be luck.</p>
              <p style={{ marginTop: "var(--s2)" }}>Creators rank up from their strategies&apos; records, and their smith wears the gear.</p>
              <div style={{ marginTop: "var(--s2)" }}><RankRows /></div>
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
