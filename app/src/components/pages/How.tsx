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
import { cooldownText, fmtDay, fmtPct } from "@/lib/format";
import { useEthUsd, useReplay } from "@/lib/hooks";
import { exampleSeries } from "@/lib/results";
import { bandLabel, bandPrices, vsHoldingAfterMove } from "@/lib/range";
import { PRESETS, type PresetKey } from "@/lib/rules-form";
import { ticksToPct } from "@/lib/rules";
import { replayFor } from "@/lib/replay-match";
import { MIN_RECORD_WEEKS } from "@/lib/stats";

const BEHIND_PRESETS: PresetKey[] = ["active", "balanced", "calm"];
const MOVES = [-10, -2.4, 2.4, 10];

/** The page in three parts, in the order a depositor needs them: their money, how it runs, and the creators. */
const GROUPS: { label: string; sections: { id: string; label: string }[] }[] = [
  {
    label: "Your money",
    sections: [
      { id: "where", label: "Where your money goes" },
      { id: "band", label: "How a band earns" },
      { id: "behind", label: "Why you can end up behind" },
      { id: "result", label: "Did it work?" },
      { id: "safety", label: "What's safe and what isn't" },
    ],
  },
  {
    label: "How it runs",
    sections: [
      { id: "moves", label: "Moving the band" },
      { id: "fees", label: "Swap fees" },
      { id: "price", label: "The price feed" },
      { id: "rules", label: "Reading a strategy's rules" },
    ],
  },
  {
    label: "Creators",
    sections: [
      { id: "paid", label: "How creators are paid" },
      { id: "hallmarks", label: "Hallmarks and copies" },
      { id: "ranks", label: "Badges and ranks" },
    ],
  },
];
const IDS = GROUPS.flatMap((g) => g.sections.map((s) => s.id));

export function How() {
  const replay = useReplay();
  const ethUsd = useEthUsd() ?? 0;
  const [active, setActive] = useState(IDS[0]);
  const [ahead, setAhead] = useState(true);
  const a = PRESETS.active.config;
  const data = replay.data;
  const rp = data ? replayFor(a, data.data, data.settings) : null;
  const ex = rp ? exampleSeries(rp) : null;
  const week = data ? replayWeekLabel(data.data.times) : "";
  const band = bandPrices(ethUsd, a.halfWidth);

  useEffect(() => {
    const els = IDS.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
        if (vis) setActive(vis.target.id);
      },
      { rootMargin: "-90px 0px -55% 0px" },
    );
    els.forEach((e) => obs.observe(e));
    // The last sections are too short to reach the trigger line, so at the bottom of the page the last one is current.
    const atEnd = () => {
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) setActive(IDS[IDS.length - 1]);
    };
    window.addEventListener("scroll", atEnd, { passive: true });
    atEnd();
    return () => {
      obs.disconnect();
      window.removeEventListener("scroll", atEnd);
    };
  }, []);

  return (
    <main id="main">
      <div className="wrap">
        <h1>How it works</h1>
        <div className="scene">
          <HowSceneCanvas ahead={ahead} />
          <div className="captions">
            <span>A creator forges the rules once</span>
            <span>Your money earns trading fees</span>
            <span>The creator is paid only if you&apos;re ahead</span>
          </div>
          <div className="quick" role="group" aria-label="Show ahead or behind" style={{ justifyContent: "flex-end" }}>
            <button type="button" aria-pressed={ahead} onClick={() => setAhead(true)}>Ahead</button>
            <button type="button" aria-pressed={!ahead} onClick={() => setAhead(false)}>Behind</button>
          </div>
        </div>
        <div className="howgrid">
          <nav className="toc" aria-label="Contents">
            {GROUPS.map((g) => (
              <div key={g.label} className="tocgroup">
                <span className="toclabel">{g.label}</span>
                {g.sections.map((s) => (
                  <a key={s.id} href={`#${s.id}`} aria-current={active === s.id ? "true" : undefined}>
                    {s.label}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="howbody">
            <section id="where">
              <h2>Where your money goes</h2>
              <p>You put ETH, USDC or both into a strategy. The strategy adds them to a Uniswap pool where traders swap between the two, and every swap pays a fee. Your share of those fees is what you earn.</p>
              <div className="rows">
                <Row k="You deposit">ETH, USDC or both. With one token, part of it is swapped into the mix the strategy needs.</Row>
                <Row k="You earn">A share of every swap fee while ETH trades inside the strategy&apos;s band.</Row>
                <Row k="You withdraw">Any time from the next block on, in ETH, USDC or both.</Row>
              </div>
            </section>

            <section id="band">
              <h2>How a band earns</h2>
              <p>A strategy puts most of your money in a price band around today&apos;s ETH price. While ETH trades inside the band, swaps use your money and you earn. If ETH leaves the band, your money sits in one token and earns nothing until the band is moved.</p>
              {ethUsd > 0 && data ? (
                <div className="visual">
                  <BandPicture prices={data.data.oracle.map((v) => v / 1e8)} today={ethUsd} halfWidth={a.halfWidth} width={560} />
                  <p className="note">Active ETH&apos;s band, {bandLabel(a.halfWidth)}, against the backtest weeks.</p>
                </div>
              ) : null}
              <div className="rows">
                <Row k="Narrow band">Earns more per dollar while ETH is inside it, but ETH leaves it sooner.</Row>
                <Row k="Wide band">Earns less per dollar, and ETH stays inside it longer.</Row>
                <Row k="Safety share">A small slice spread over every price. It always earns a little and never has to move.</Row>
              </div>
            </section>

            <section id="behind">
              <h2>Why you can end up behind</h2>
              <p>A band trades against the market. When ETH rises it sells ETH, and when ETH falls it buys. So after a big move you hold less of whatever went up than if you had simply kept your coins. Fees have to make up that gap. In a week when ETH falls steadily, nearly every strategy ends up behind, so compare a strategy with the others in the same week too, not only with holding.</p>
              <table className="weeks">
                <thead>
                  <tr>
                    <th>If ETH moves</th>
                    {BEHIND_PRESETS.map((k) => <th key={k} className="r">{PRESETS[k].from}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {MOVES.map((m) => (
                    <tr key={m}>
                      <td><span className="n">{`${m > 0 ? "+" : "−"}${fmtPct(Math.abs(m))}%`}</span></td>
                      {BEHIND_PRESETS.map((k) => <td key={k} className="r"><Signed value={vsHoldingAfterMove(PRESETS[k].config.halfWidth, m)} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">Each band against just holding, before fees, with the band left where it was. A 2.4% move is about one typical day for ETH, measured over the 30 days before the backtest. Narrow bands fall behind faster and earn more fees to make up for it.</p>
            </section>

            <section id="result">
              <h2>Did it work?</h2>
              <p>Compare what you have with what you would have had by simply holding. {rp ? `Here is $1,000 put into Active ETH on ${fmtDay(rp.times[0])}, backtested on real prices.` : ""}</p>
              {ex && rp ? (
                <div className="visual">
                  <DotChart {...ex} name="Strategy" width={560} span={[fmtDay(rp.times[0]), fmtDay(rp.times[rp.times.length - 1])]} />
                  <ReplayWeeks replay={rp} />
                  <p className="note">Backtest over {week} on mainnet prices and trades, scaled to Poolsmith&apos;s size. It is a model, not live results: arbitrage may be counted twice, Chainlink&apos;s price can lag by up to 0.5%, and the gas for moving a band leaves out the layer-1 fee.</p>
                </div>
              ) : null}
            </section>

            <section id="safety">
              <h2>What&apos;s safe and what isn&apos;t</h2>
              <p>What a strategy can and can&apos;t do with your money, and what can still go wrong.</p>
              <div className="rows">
                <Row k="The rules">Locked when the strategy is forged. Nobody can change them, not even its creator.</Row>
                <Row k="Withdrawing">Always open. A creator can stop new deposits, never withdrawals.</Row>
                <Row k="Ending up behind">
                  You can.{" "}
                  {rp ? (
                    <>
                      Active ETH finished <Signed value={rp.resultPct} /> against holding in the backtest.
                    </>
                  ) : null}
                </Row>
                <Row k="A stale price">Bands stop moving until the feed is back, so a strategy can sit outside its band and earn nothing.</Row>
                <Row k="The code">Tested, not audited, and it can&apos;t be upgraded. A fix means a new version you choose to move to.</Row>
              </div>
            </section>

            <section id="moves">
              <h2>Moving the band</h2>
              <p>Nobody manages a strategy, not even its creator. Its rules decide when the band may move, and anyone can then move it. When ETH drifts too far from the middle of the band, the band is moved back around the price and starts earning again. If you were behind holding, moving the band makes that permanent, because the band no longer waits for the price to come back.</p>
              <div className="rows">
                <Row k="Who moves it">Anyone, once the rules allow it. No one holds a key that could change a strategy or move it early.</Row>
                <Row k="During a trade">A trade through the pool can ask to move bands that are due on its way through. A band moves when its strategy&apos;s gas budget can pay the trader for the gas. Poolsmith&apos;s own bot sends these trades today, and anyone else can too.</Row>
                <Row k="When">ETH has passed the strategy&apos;s &quot;moves back when&quot; point, the wait since the last move is over, and the daily limit isn&apos;t used up.</Row>
                <Row k="Safety checks">Chainlink&apos;s price is fresh and the pool&apos;s price is close to it. Otherwise the move is refused, so pushing the pool&apos;s price can&apos;t force one.</Row>
                <Row k="What happens">The band is lifted and placed around the price again. Nothing is swapped. Any leftover token waits just beside the price and fills as traders swap. The safety share stays put.</Row>
                <Row k="Who pays the gas">The strategy&apos;s gas budget, a small slice of its fees, repays whoever moved it, and only when the band actually moves. The money in the band is never touched.</Row>
              </div>
            </section>

            <section id="fees">
              <h2>Swap fees</h2>
              <p>Every strategy shares one Uniswap v4 pool, run by Poolsmith&apos;s hook. Only Poolsmith can add money to the pool, and nobody can inflate its fees with donations. The fee on each swap is set by Uniswap Labs&apos; VolatilePair fee engine.</p>
              <div className="rows">
                <Row k="Quiet market"><span className="n">0.0195%</span> of the swap, buying or selling.</Row>
                <Row k="After a move">One side gets dearer, up to <span className="n">0.0347%</span> of the swap, and the other cheaper. It eases back over the next blocks.</Row>
                <Row k="Price-correcting trades">After the price jumps, trades in the next block that push it back pay an extra fee worth half the jump. That half goes to depositors instead of the trader.</Row>
                <Row k="Pushing in one block">Swaps that keep pushing the price the same way within a block pay more.</Row>
              </div>
              <p className="note">Set once when the hook was deployed, scaled from Uniswap&apos;s own settings to Unichain&apos;s 1 second blocks.</p>
            </section>

            <section id="price">
              <h2>The price feed</h2>
              <p>Poolsmith reads ETH/USD and USDC/USD from Chainlink for two things only: deciding when a band moves, and working out the creator&apos;s cut. Your share of the pool never depends on it, because deposits and withdrawals are in ETH and USDC.</p>
              <div className="rows">
                <Row k="If it goes stale">Bands stop moving and no new strategies can be forged. This app also pauses deposits. Withdrawals keep working.</Row>
                <Row k="The cut meanwhile">Uses the last good price for up to one more day, then is waived.</Row>
              </div>
            </section>

            <section id="rules">
              <h2>Reading a strategy&apos;s rules</h2>
              <p>Every strategy page lists the same settings. These are Active ETH&apos;s.</p>
              <div className="rows">
                <Row k="Band">{ethUsd > 0 ? <span className="n">{`${usd(band.low)} to ${usd(band.high)}`}</span> : null} <span className="note">{bandLabel(a.halfWidth)} around today&apos;s price</span></Row>
                <Row k="Safety share"><span className="n">{`${fmtPct(a.floorShareE6 / 10_000)}%`}</span> <span className="note">of the money, spread over every price</span></Row>
                <Row k="Moves back when"><span className="note">ETH is</span> <span className="n">{`${fmtPct(ticksToPct(a.trigger))}%`}</span> <span className="note">from the middle of the band</span></Row>
                <Row k="Wait between moves"><span className="n">{cooldownText(a.cooldown)}</span></Row>
                <Row k="Moves per day"><span className="n">{a.maxRebalancesPerDay}</span> <span className="note">at most</span></Row>
                <Row k="Gas budget"><span className="n">{`${fmtPct(a.keeperShareE6 / 10_000)}%`}</span> <span className="note">of fees, to repay whoever moves the band</span></Row>
                <Row k="Creator's cut"><span className="n">{`${fmtPct(a.royaltyE6 / 10_000)}%`}</span> <span className="note">of your gain over holding</span></Row>
              </div>
            </section>

            <section id="paid">
              <h2>How creators are paid</h2>
              <p>The creator takes a cut of your gain over holding, and only when you withdraw. If you were behind before, you first have to make that back.</p>
              <table className="weeks">
                <thead><tr><th>You withdraw</th><th className="r">Counts as gain</th><th className="r">Creator gets</th></tr></thead>
                <tbody>
                  <tr><td>$50 behind holding</td><td className="r"><span className="n">$0</span></td><td className="r"><span className="n">$0</span></td></tr>
                  <tr><td>Later, $100 ahead</td><td className="r"><span className="n">$50</span></td><td className="r"><span className="n">$10</span></td></tr>
                </tbody>
              </table>
              <p className="note">With a 20% cut. The first $50 of the $100 only makes back what you were behind.</p>
            </section>

            <section id="hallmarks">
              <h2>Hallmarks and copies</h2>
              <div className="hmrow">
                <Hallmark seed="poolsmith-how-it-works" size={48} />
                <p>Every strategy gets a hallmark, a stamp made from its exact rules. The first strategy with a set of rules is the Original. Anyone who registers the same rules later is labelled a copy and starts with an empty record. Original only means first to register.</p>
              </div>
            </section>

            <section id="ranks">
              <h2>Badges and ranks</h2>
              <p>Badges come only from what happened on-chain. Hover one to see how it&apos;s earned.</p>
              <div className="visual"><BadgeShelf earned={BADGES.map((b) => b.id)} /></div>
              <p className="lead2">Creators rank up from their strategies&apos; records, and the smith on their profile wears the gear. Strategies are ranked on the leaderboard once they have {MIN_RECORD_WEEKS} weeks of record, because one good week can be luck.</p>
              <div className="visual"><RankRows /></div>
              <p className="howcta">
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
