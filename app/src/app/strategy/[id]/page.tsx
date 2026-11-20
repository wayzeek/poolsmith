"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Charter } from "@/components/Charter";
import { DepositForm } from "@/components/DepositForm";
import { Hallmark } from "@/components/Hallmark";
import { RangeDiagram } from "@/components/RangeDiagram";
import { RecordView } from "@/components/RecordView";
import { SmithActions } from "@/components/SmithActions";
import { WithdrawForm } from "@/components/WithdrawForm";
import { fmtDate, fmtUsdc, shortAddress } from "@/lib/format";
import { useMarket, useStrategy } from "@/lib/hooks";
import { strategyAssets, valueOf } from "@/lib/liquidity";
import { tickOfPrice, tickToUsd } from "@/lib/record";

export default function StrategyPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const strategy = useStrategy(id);
  const market = useMarket();
  const s = strategy.data;

  if (strategy.isLoading) return <p className="hint">Reading the strategy from the vault.</p>;
  if (strategy.error)
    return (
      <div className="page-head">
        <h1>Could not read the strategy</h1>
        <p>
          The node did not answer. Check that it is running and the network is right, then reload.{" "}
          <Link href="/">Back to the strategies.</Link>
        </p>
      </div>
    );
  // getStrategy returns an empty record, not a revert, for an id that was never forged.
  if (!s || /^0x0+$/.test(s.smith))
    return (
      <div className="page-head">
        <h1>No such strategy</h1>
        <p>
          The vault has no strategy {Number.isFinite(id) ? id : "with that id"}. <Link href="/">Back to the strategies.</Link>
        </p>
      </div>
    );

  const tvl = market.data?.hasOracle ? valueOf(strategyAssets(s, market.data.sqrtPool), market.data.price) : null;
  const m = market.data;
  const oracleNotice = !m || !m.hasOracle
    ? "The price feed has no usable reading. Rebalances are paused and values here are not priced. Withdrawals still work, and no royalty is charged while the price is missing."
    : m.staleness > 2_000_000
      ? "The price feed is more than two heartbeats old. Withdrawals still work, but no royalty is charged until it updates."
      : m.staleness > 1_000_000
        ? "The price feed is older than its heartbeat. Rebalances are paused. A withdrawal prices its royalty at the last valid price."
        : null;

  return (
    <div className="stack">
      <section>
        <div className="strategy-head">
          <Hallmark hash={s.hallmark} isCopy={s.isCopy} size="lg" />
          <div>
            <h1>Strategy {s.id}</h1>
            <p className="status-line" style={{ marginTop: 10 }}>
              {s.isCopy ? "Copy of an earlier configuration" : "First registered"}
              {s.retired ? ", retired" : ""}
            </p>
            <p className="code" style={{ marginTop: 6 }}>
              {s.hallmark}
            </p>
          </div>
        </div>
        <div className="rules-grid">
          <div>
            <Charter rules={s.config} />
            <p className="hint" style={{ marginTop: 18, maxWidth: "62ch" }}>
              These rules were fixed at the forge on {fmtDate(Number(s.forgedAt))}. Nobody can change them.
            </p>
          </div>
          <div>
            <h2 className="head" style={{ fontSize: "var(--step-1)", marginBottom: 14 }}>
              Where the liquidity sits
            </h2>
            <RangeDiagram
              half={(s.baseUpper - s.baseLower) / 2}
              trigger={s.config.trigger}
              centerTick={(s.baseUpper + s.baseLower) / 2}
              limit={s.limitLiquidity > 0n ? { lower: s.limitLower, upper: s.limitUpper } : null}
              oracleTick={m?.hasOracle ? tickOfPrice(m.price) : null}
              label={`Where strategy ${s.id} holds liquidity: the floor across every price, the base position from $${Math.round(tickToUsd(s.baseLower)).toLocaleString("en-US")} to $${Math.round(tickToUsd(s.baseUpper)).toLocaleString("en-US")}${s.limitLiquidity > 0n ? ", and a limit position beside it" : ""}.`}
            />
          </div>
        </div>
      </section>

      <dl className="facts" style={{ margin: 0 }}>
        <div className="fact">
          <dt>Smith</dt>
          <dd className="num">{shortAddress(s.smith)}</dd>
        </div>
        <div className="fact">
          <dt>Parent</dt>
          <dd>{s.parent > 0n ? <Link href={`/strategy/${s.parent}`}>Strategy {s.parent.toString()}</Link> : "None"}</dd>
        </div>
        <div className="fact">
          <dt>Registration</dt>
          <dd>{s.isCopy ? "A copy" : "First registered"}</dd>
        </div>
        <div className="fact">
          <dt>Status</dt>
          <dd>{s.retired ? "Retired" : "Open to deposits"}</dd>
        </div>
        <div className="fact">
          <dt>Held at oracle price</dt>
          <dd className="num">{tvl === null ? "No price" : fmtUsdc(tvl, true)}</dd>
        </div>
        <div className="fact">
          <dt>Last rebalance</dt>
          <dd className="num">{fmtDate(Number(s.lastRebalance))}</dd>
        </div>
      </dl>

      <div className="cols">
        <DepositForm strategy={s} />
        <WithdrawForm strategy={s} />
      </div>

      <SmithActions strategy={s} />

      <section className="panel" aria-labelledby="oracle-h">
        <h2 id="oracle-h">The price feed</h2>
        {oracleNotice && <p className="notice warn" role="status">{oracleNotice}</p>}
        <p className="notice">
          Rebalances need a fresh reading of ETH/USD divided by USDC/USD, no older than the feed&rsquo;s heartbeat, and a broken feed can stop them but never a
          withdrawal. A withdrawal prices its royalty at the last valid reading when the current one is stale. That fallback lasts one further heartbeat. After
          that no royalty is charged, which a depositor could only use during a feed outage of more than two days.
        </p>
      </section>

      <section className="panel">
        <h2>Record</h2>
        <RecordView strategy={s} />
      </section>
    </div>
  );
}
