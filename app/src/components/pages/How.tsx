"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWidth } from "@/lib/use-width";
import { BadgeShelf } from "../Badges";
import { BandHistory } from "../DotChart";
import { Row, Signed } from "../ui";
import { Hallmark, HowSceneCanvas } from "../art";
import { RankRows } from "../RankRows";
import { replayWeekLabel } from "../Shell";
import { BADGES } from "@/lib/badges";
import { usd } from "@/lib/copy";
import { cooldownText, fmtDay, fmtPct } from "@/lib/format";
import { useEthUsd, useReplay } from "@/lib/hooks";
import { bandLabel, bandPrices, vsHoldingAfterMove } from "@/lib/range";
import { PRESETS, type PresetKey } from "@/lib/rules-form";
import { ticksToPct } from "@/lib/rules";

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
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyW = useWidth(bodyRef);
  const a = PRESETS.active.config;
  const data = replay.data;
  const band = bandPrices(ethUsd, a.halfWidth);
  // Active ETH's band placed on the backtest's real prices at its start and left there, to show ETH leaving it.
  const bandEx = (() => {
    if (!data || data.data.times.length < 2) return null;
    const times = data.data.times;
    const prices = data.data.oracle.map((v, i) => ({ time: times[i], price: v / 1e8 }));
    const first = prices[0].price;
    const end = times[times.length - 1];
    return {
      prices,
      bands: [{ from: times[0], low: first * Math.pow(1.0001, -a.halfWidth), high: first * Math.pow(1.0001, a.halfWidth) }],
      start: times[0],
      end,
      today: prices[prices.length - 1].price,
      label: replayWeekLabel(times),
    };
  })();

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
          <div className="howbody" ref={bodyRef}>
            <section id="where">
              <h2>Where your money goes</h2>
              <p>You put ETH, USDC or both into a strategy. The strategy adds them to a Uniswap pool where traders swap between the two, and every swap pays a fee. Your share of those fees is what you earn.</p>
              <div className="trio">
                <div>
                  <h3>You deposit</h3>
                  <p>ETH, USDC or both. With one token, part of it is swapped into the mix the strategy needs.</p>
                </div>
                <div>
                  <h3>You earn</h3>
                  <p>A share of every swap fee while ETH trades inside the strategy&apos;s band.</p>
                </div>
                <div>
                  <h3>You withdraw</h3>
                  <p>Any time from the next block on, in ETH, USDC or both.</p>
                </div>
              </div>
            </section>

            <section id="band">
              <h2>How a band earns</h2>
              <p>A strategy puts most of your money in a price band around ETH&apos;s price. While ETH trades inside the band, swaps use your money and you earn. When ETH leaves the band, your money sits in one token and earns nothing until the band is moved.</p>
              {bandEx ? (
                <div className="visual">
                  <BandHistory prices={bandEx.prices} bands={bandEx.bands} moves={[]} start={bandEx.start} end={bandEx.end} today={bandEx.today} width={bodyW ? Math.min(600, bodyW) : 600} fmtDay={fmtDay} endLabel={fmtDay(bandEx.end)} />
                </div>
              ) : null}
              <p>{bandEx ? `Above, Active ETH's band (${bandLabel(a.halfWidth)}) placed on ETH's real price of ${bandEx.label} and never moved: ETH leaves it within days. ` : ""}A narrow band earns more per dollar while ETH is inside it, but ETH leaves it sooner. A wide band earns less and keeps ETH inside longer. Every strategy also keeps a small safety share spread over every price, which always earns a little and never has to move.</p>
            </section>

            <section id="behind">
              <h2>Why you can end up behind</h2>
              <p>A band trades against the market. When ETH rises it sells ETH, and when ETH falls it buys. So after a big move you hold less of whatever went up than if you had simply kept your coins, and fees have to make up that gap. The table shows that gap for each demo strategy, before fees, with the band left where it was. A 2.4% move is about one typical day for ETH.</p>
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
              <p>In a week when ETH falls steadily, nearly every strategy ends up behind holding. That is why the leaderboard compares strategies with each other in the same weeks, not only with holding.</p>
            </section>

            <section id="safety">
              <h2>What&apos;s safe and what isn&apos;t</h2>
              <div className="pair">
                <div>
                  <h3>Fixed by the contracts</h3>
                  <ul className="plain">
                    <li>The rules are locked when a strategy is forged. Nobody can change them, the creator included.</li>
                    <li>Withdrawals are always open. A creator can stop new deposits, never withdrawals.</li>
                    <li>The code can&apos;t be upgraded. A fix means a new version you choose to move to.</li>
                  </ul>
                </div>
                <div>
                  <h3>What can still go wrong</h3>
                  <ul className="plain">
                    <li>You can end up behind holding when ETH moves a lot one way.</li>
                    <li>If the price feed goes stale, bands stop moving, so a strategy can sit outside its band and earn nothing.</li>
                    <li>The contracts are tested but not audited.</li>
                  </ul>
                </div>
              </div>
            </section>

            <section id="moves">
              <h2>Moving the band</h2>
              <p>Nobody manages a strategy, not even its creator. Its rules decide when the band may move, and then anyone can move it. Here is what happens, in order.</p>
              <ol className="sequence">
                <li>
                  <h3>ETH drifts too far</h3>
                  <p>ETH passes the strategy&apos;s &quot;moves back when&quot; point, the wait since the last move is over, and the daily limit isn&apos;t used up.</p>
                </li>
                <li>
                  <h3>Anyone asks for the move</h3>
                  <p>Any wallet can call it, or a trade through the pool can ask to move bands that are due on its way through. Poolsmith&apos;s own bot sends these trades today, and anyone else can too.</p>
                </li>
                <li>
                  <h3>The safety checks pass</h3>
                  <p>Chainlink&apos;s price is fresh and the pool&apos;s price is close to it. Otherwise the move is refused, so pushing the pool&apos;s price can&apos;t force one.</p>
                </li>
                <li>
                  <h3>The band is placed around the price again</h3>
                  <p>Nothing is swapped. Any leftover token waits just beside the price and fills as traders swap. If you were behind holding, the move makes that permanent, because the band no longer waits for the price to come back.</p>
                </li>
                <li>
                  <h3>The mover is repaid</h3>
                  <p>The strategy&apos;s gas budget, a small slice of its fees, repays whoever moved it, and only when the band actually moves. The money in the band is never touched.</p>
                </li>
              </ol>
            </section>

            <section id="fees">
              <h2>Swap fees</h2>
              <p>Every strategy shares one Uniswap v4 pool, run by Poolsmith&apos;s hook. Only Poolsmith can add money to the pool, and nobody can inflate its fees with donations. The fee on each swap comes from Uniswap Labs&apos; VolatilePair fee engine, with settings scaled from Uniswap&apos;s own to Unichain&apos;s one-second blocks.</p>
              <table className="weeks">
                <thead><tr><th>When</th><th className="r">Fee on the swap</th></tr></thead>
                <tbody>
                  <tr><td>Quiet market, either direction</td><td className="r"><span className="n">0.0195%</span></td></tr>
                  <tr><td>Just after a move, the dearer side</td><td className="r"><span className="n">up to 0.0347%</span></td></tr>
                  <tr><td>Pushing the price back after a jump</td><td className="r">plus half the jump</td></tr>
                  <tr><td>Pushing the same way within a block</td><td className="r">rises with each swap</td></tr>
                </tbody>
              </table>
              <p>The extra fee on trades that push the price back after a jump goes to depositors instead of the trader.</p>
            </section>

            <section id="price">
              <h2>The price feed</h2>
              <p>Poolsmith reads ETH/USD and USDC/USD from Chainlink for two things only: deciding when a band moves, and working out the creator&apos;s cut. Your share of the pool never depends on it, because deposits and withdrawals are in ETH and USDC.</p>
              <p>If the feed goes stale, bands stop moving and no new strategies can be forged, and this app pauses deposits. Withdrawals keep working. The cut uses the last good price for up to one more day, then is waived.</p>
            </section>

            <section id="rules">
              <h2>Reading a strategy&apos;s rules</h2>
              <p>Every strategy page lists the same settings. These are Active ETH&apos;s.</p>
              <div className="rows">
                <Row k="Band">{ethUsd > 0 ? `${usd(band.low)} to ${usd(band.high)}, ${bandLabel(a.halfWidth)} around today's price` : `${bandLabel(a.halfWidth)} around today's price`}</Row>
                <Row k="Safety share">{`${fmtPct(a.floorShareE6 / 10_000)}% of the money, spread over every price`}</Row>
                <Row k="Moves back when">{`ETH is ${fmtPct(ticksToPct(a.trigger))}% from the middle of the band`}</Row>
                <Row k="Wait between moves">{`${cooldownText(a.cooldown)} at least`}</Row>
                <Row k="Moves per day">{`${a.maxRebalancesPerDay} at most`}</Row>
                <Row k="Gas budget">{`${fmtPct(a.keeperShareE6 / 10_000)}% of fees, to repay whoever moves the band`}</Row>
                <Row k="Creator's cut">{`${fmtPct(a.royaltyE6 / 10_000)}% of your gain over holding`}</Row>
              </div>
            </section>

            <section id="paid">
              <h2>How creators are paid</h2>
              <p>The creator takes a cut of your gain over holding, and only when you withdraw. If you were behind before, you first have to make that back. With a 20% cut:</p>
              <table className="weeks">
                <thead><tr><th>You withdraw</th><th className="r">Counts as gain</th><th className="r">Creator gets</th></tr></thead>
                <tbody>
                  <tr><td>$50 behind holding</td><td className="r"><span className="n">$0</span></td><td className="r"><span className="n">$0</span></td></tr>
                  <tr><td>Later, $100 ahead</td><td className="r"><span className="n">$50</span></td><td className="r"><span className="n">$10</span></td></tr>
                </tbody>
              </table>
              <p>The first $50 of the $100 only makes back what you were behind.</p>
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
              <p>Badges come only from what happened onchain. Hover or tap one to see how it&apos;s earned.</p>
              <div className="visual"><BadgeShelf earned={BADGES.map((b) => b.id)} /></div>
              <p className="lead2">Creators rank up from their strategies&apos; records, and the smith on their profile wears the gear. Strategies are ranked on the leaderboard once they have been live a week and their band has moved at least once, because a quiet week never tests a band.</p>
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
