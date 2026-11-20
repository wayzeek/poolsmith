"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Charter } from "@/components/Charter";
import { LineChart } from "@/components/LineChart";
import { fmtDay, fmtPct, fmtSignedUsdc, fmtUsdc } from "@/lib/format";
import { loadReplay, loadWeeks, type ReplayData, type ReplaySettings } from "@/lib/replay";

function weekLabel(week: string): string {
  const start = Date.parse(`${week}T00:00:00Z`) / 1000;
  return `${fmtDay(start)} to ${fmtDay(start + 7 * 86400)}`;
}

const usd0 = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const usdFromRaw = (n: number) => fmtUsdc(n, true);

function StrategyReplay({
  data,
  settings,
  index,
}: {
  data: ReplayData;
  settings: ReplaySettings | null;
  index: number;
}) {
  const { name, result: r } = data.strategies[index];
  const rules = settings?.strategies.find((s) => s.name === name);
  const gap = r.exitGross - r.exitHold;
  const gapPct = r.exitHold ? (gap / r.exitHold) * 100 : 0;
  const ahead = gap >= 0;

  return (
    <section className="replay-strategy" aria-labelledby={`s-${index}`}>
      <div>
        <h2 id={`s-${index}`}>{name}</h2>
        <p className="verdict head" style={{ margin: "10px 0 18px" }}>
          <span className={ahead ? "ahead" : "behind"}>
            Finished {usdFromRaw(Math.abs(gap))} {ahead ? "ahead of" : "behind"} holding
          </span>
          <span className="hint" style={{ fontFamily: "var(--font-body)", fontWeight: 400, fontSize: "var(--step-0)", marginLeft: 10 }}>
            ({fmtPct(Math.abs(gapPct))}%)
          </span>
        </p>
        <LineChart
          times={data.times}
          format={(n) => usdFromRaw(n)}
          tipFormat={(n) => fmtUsdc(n)}
          label={`${name}: a depositor's position value against holding, hourly across the week. It finished ${usdFromRaw(Math.abs(gap))} ${ahead ? "ahead of" : "behind"} holding.`}
          series={[
            { id: "hold", label: "Holding", values: r.hold, color: "var(--scale)", dash: "5 4", width: 1.75 },
            { id: "value", label: "Depositor value", values: r.value, color: "var(--ink)", width: 2.25 },
          ]}
          gap={{ a: "value", b: "hold", ahead: "var(--ahead)", behind: "var(--behind)" }}
        />
        <div className="legend">
          <span>
            <i style={{ borderColor: "var(--ink)" }} />
            Depositor value
          </span>
          <span>
            <i style={{ borderColor: "var(--scale)", borderTopStyle: "dashed" }} />
            Holding what was deposited
          </span>
          <span>
            <i className="fill" style={{ background: "var(--ahead)" }} />
            Ahead of holding
          </span>
          <span>
            <i className="fill" style={{ background: "var(--behind)" }} />
            Behind holding
          </span>
        </div>
      </div>
      <div className="panel" style={{ gap: 20 }}>
        <dl className="kv">
          <div>
            <dt>Exit value</dt>
            <dd className="num">{fmtUsdc(r.exitGross)}</dd>
          </div>
          <div>
            <dt>Holding would have given</dt>
            <dd className="num">{fmtUsdc(r.exitHold)}</dd>
          </div>
          <div>
            <dt>Result against holding</dt>
            <dd className={`num ${ahead ? "ahead" : "behind"}`}>{fmtSignedUsdc(gap)}</dd>
          </div>
          <div>
            <dt>Rebalances</dt>
            <dd className="num">{r.rebalances}</dd>
          </div>
          <div>
            <dt>Royalty paid to the smith</dt>
            <dd className="num">{fmtUsdc(r.royalty)}</dd>
          </div>
        </dl>
        {r.royalty === 0 && (
          <p className="notice">
            {ahead
              ? "No royalty was paid on this exit."
              : "The smith earned nothing. The depositor finished behind holding, and a royalty is only ever taken from a gain over holding."}
          </p>
        )}
        {rules && (
          <div>
            <h3 style={{ marginBottom: 10 }}>Rules</h3>
            <Charter rules={rules} small />
            {rules.why && <p className="hint" style={{ marginTop: 12 }}>Width chosen as: {rules.why.replace("+-", "\u00b1")}.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

export default function ReplayPage() {
  const weeks = useQuery({ queryKey: ["replay-weeks"], queryFn: loadWeeks });
  const [week, setWeek] = useState<string | null>(null);
  useEffect(() => {
    if (!week && weeks.data?.length) setWeek(weeks.data[weeks.data.length - 1]);
  }, [week, weeks.data]);

  const replay = useQuery({
    queryKey: ["replay", week],
    enabled: !!week,
    queryFn: () => loadReplay(week!),
    staleTime: Infinity,
  });
  const d = replay.data?.data;
  const settings = replay.data?.settings ?? null;

  return (
    <>
      <div className="page-head">
        <h1>Replay of real weeks</h1>
        <p>
          Each week replays real Chainlink ETH/USD rounds and the swaps of Uniswap&rsquo;s mainnet USDC/WETH 0.05% pool in that week, scaled by the ratio of
          liquidity. A swap reaches Poolsmith only when its price and fee beat the mainnet pool&rsquo;s, and only until Poolsmith&rsquo;s price catches up. The
          rest is counted as routed away.
        </p>
        <p>
          Each strategy&rsquo;s range, trigger, cooldown and rebalance limit come from ETH&rsquo;s volatility over the 30 days before the week. The keeper share is
          calibrated from a first replay pass of the week itself, and the floor and royalty are fixed choices that only make the strategies differ.
        </p>
      </div>

      {weeks.data && weeks.data.length === 0 && <p className="error">No replay results were found. Run the replay, then rebuild the app.</p>}
      {weeks.data && weeks.data.length > 0 && (
        <div className="weeks" role="group" aria-label="Week">
          {weeks.data.map((w) => (
            <button key={w} aria-pressed={w === week} onClick={() => setWeek(w)}>
              {weekLabel(w)}
            </button>
          ))}
        </div>
      )}

      {replay.isLoading && week && <p className="hint" style={{ marginTop: 32 }}>Loading the week.</p>}
      {replay.error && (
        <p className="error" role="alert" style={{ marginTop: 32 }}>
          {(replay.error as Error).message}
        </p>
      )}

      {d && (
        <div className="replay-grid" style={{ marginTop: 48 }}>
          <section>
            <h2>ETH price that week</h2>
            <p className="hint" style={{ margin: "6px 0 14px" }}>
              Chainlink ETH/USD, hourly. {d.swapsReplayed.toLocaleString("en-US")} swaps went through Poolsmith,{" "}
              {d.swapsRoutedAway.toLocaleString("en-US")} were routed away to mainnet, {d.swapsSkipped.toLocaleString("en-US")} were skipped and{" "}
              {d.swapsFailed.toLocaleString("en-US")} failed.
            </p>
            <LineChart
              times={d.times}
              format={(n) => usd0(n)}
              label={`ETH price in US dollars across the week, from ${usd0(d.oracle[0] / 1e8)} to ${usd0(d.oracle[d.oracle.length - 1] / 1e8)}.`}
              series={[{ id: "eth", label: "ETH", values: d.oracle.map((x) => x / 1e8), color: "var(--ink)", width: 2 }]}
              height={200}
            />
          </section>
          {d.valueNote && (
            <section aria-labelledby="note-h">
              <h2 id="note-h" style={{ fontSize: "var(--step-1)" }}>How to read the value lines</h2>
              <p className="notice" style={{ marginTop: 10 }}>
                {d.valueNote} The last point of each line leaves out fees not yet collected, which are collected at exit, so the exit value can sit a little above where the
                line ends.
              </p>
            </section>
          )}
          {d.strategies.map((_, i) => (
            <StrategyReplay key={i} data={d} settings={settings} index={i} />
          ))}
        </div>
      )}
    </>
  );
}
