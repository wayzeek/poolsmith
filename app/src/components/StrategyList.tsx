"use client";

import Link from "next/link";
import { Hallmark } from "./Hallmark";
import { fmtUsdc, shortAddress } from "@/lib/format";
import { useMarket, useStrategies } from "@/lib/hooks";
import { strategyAssets, valueOf } from "@/lib/liquidity";
import { summary } from "@/lib/rules";

export function StrategyList() {
  const strategies = useStrategies();
  const market = useMarket();

  if (strategies.isLoading) return <p className="hint">Reading strategies from the vault.</p>;
  if (strategies.error)
    return (
      <p className="error" role="alert">
        Could not read the vault. Check that your node is running and the network is right, then reload.
      </p>
    );
  if (!strategies.data?.length)
    return (
      <p>
        Nothing has been forged yet. <Link href="/forge">Forge the first strategy.</Link>
      </p>
    );

  return (
    <ul className="strategies">
      {strategies.data.map((s) => {
        const tvl = market.data?.hasOracle ? valueOf(strategyAssets(s, market.data.sqrtPool), market.data.price) : null;
        return (
          <li key={s.id}>
            <Link href={`/strategy/${s.id}`} className="strategy-row">
              <Hallmark hash={s.hallmark} isCopy={s.isCopy} size="sm" />
              <div>
                <div className="strategy-name head">
                  <span>Strategy {s.id}</span>
                  {s.isCopy ? <span className="tag copy">Copy</span> : <span className="tag">First registered</span>}
                  {s.retired && <span className="tag">Retired</span>}
                  {s.parent > 0n && <span className="tag">Reforged from {s.parent.toString()}</span>}
                </div>
                <div className="strategy-meta">
                  Smith <span className="num">{shortAddress(s.smith)}</span>. {summary(s.config)}.
                </div>
              </div>
              <div className="strategy-tvl num">
                {tvl === null ? "No price" : fmtUsdc(tvl, true)}
                <small>held at oracle price</small>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
