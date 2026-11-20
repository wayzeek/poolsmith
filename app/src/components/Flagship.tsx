"use client";

import Link from "next/link";
import { Hallmark } from "./Hallmark";
import { RangeDiagram } from "./RangeDiagram";
import { Result, useRegister } from "./StrategyList";
import { fmtUsdc, shortAddress } from "@/lib/format";
import { useMarket } from "@/lib/hooks";
import { tickOfPrice } from "@/lib/record";
import { summary } from "@/lib/rules";

/** The strategy holding the most value, struck large with its record and its range beside it. */
export function Flagship() {
  const { rows, strategies } = useRegister();
  const market = useMarket();
  const open = rows.filter((r) => !r.s.retired);
  const top = (open.length ? open : rows)[0];
  if (strategies.isLoading) return <div className="flagship flagship-pending" aria-hidden="true" />;
  if (!top) return null;
  const { s, tvl } = top;
  const m = market.data;
  return (
    <div className="flagship">
      <Link href={`/strategy/${s.id}`} aria-label={`Strategy ${s.id}, the largest strategy`}>
        <Hallmark hash={s.hallmark} isCopy={s.isCopy} size="lg" />
      </Link>
      <div>
        <Link href={`/strategy/${s.id}`} className="flagship-name head">
          Strategy {s.id}
        </Link>
        <div className="flagship-meta">
          <span>
            Smith <span className="num">{shortAddress(s.smith)}</span>
          </span>
          <span className="flagship-rules">{summary(s.config)}</span>
          <span>
            {tvl === null ? (
              "No price available"
            ) : (
              <>
                <span className="num">{fmtUsdc(tvl, true)}</span> held{open.length > 1 ? ", the most of any open strategy" : ""}
              </>
            )}
            .{" "}
            <span className="flagship-result">
              <Result s={s} inline />
            </span>
          </span>
        </div>
      </div>
      <RangeDiagram
        half={(s.baseUpper - s.baseLower) / 2}
        trigger={s.config.trigger}
        centerTick={(s.baseUpper + s.baseLower) / 2}
        limit={s.limitLiquidity > 0n ? { lower: s.limitLower, upper: s.limitUpper } : null}
        oracleTick={m?.hasOracle ? tickOfPrice(m.price) : null}
        label={`Where strategy ${s.id} holds liquidity.`}
      />
    </div>
  );
}
