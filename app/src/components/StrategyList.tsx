"use client";

import Link from "next/link";
import { Hallmark } from "./Hallmark";
import { fmtSignedUsdc, fmtUsdc, resultTone, shortAddress } from "@/lib/format";
import { useMarket, useResults, useStrategies } from "@/lib/hooks";
import { strategyAssets, valueOf } from "@/lib/liquidity";
import { summary } from "@/lib/rules";
import type { StrategyData } from "@/lib/types";

/** What depositors who have left made against holding: undefined when nobody has, null while loading, false if unreadable. */
export function useResult(s: StrategyData): number | null | undefined | false {
  const results = useResults();
  if (results.isError) return false;
  if (!results.data) return null;
  return results.data.get(s.id)?.resultVsHold;
}

/** Strategies with their value held at the oracle price, largest first. */
export function useRegister() {
  const strategies = useStrategies();
  const market = useMarket();
  const rows = (strategies.data ?? []).map((s) => ({
    s,
    tvl: market.data?.hasOracle ? valueOf(strategyAssets(s, market.data.sqrtPool), market.data.price) : null,
  }));
  rows.sort((a, b) => (b.tvl ?? -1) - (a.tvl ?? -1) || a.s.id - b.s.id);
  return { rows, strategies };
}

/** "Result against holding" as a figure plus a caption, or the reason there is none. `inline` sets it in running text. */
export function Result({ s, inline = false }: { s: StrategyData; inline?: boolean }) {
  const r = useResult(s);
  if (r === null) return <span className="hint">Reading</span>;
  if (r === false) return <span className="hint">Unavailable</span>;
  if (r === undefined) return <span className="hint">No exits yet</span>;
  if (inline)
    return (
      <>
        <span className={`num ${resultTone(r)}`}>{fmtSignedUsdc(r)}</span> against holding
      </>
    );
  return (
    <span className={`num ${resultTone(r)}`}>
      {fmtSignedUsdc(r)}
      <small>against holding</small>
    </span>
  );
}

export function StrategyList() {
  const { rows, strategies } = useRegister();

  if (strategies.isLoading) return <p className="hint">Reading strategies from the vault.</p>;
  if (strategies.error)
    return (
      <p className="error" role="alert">
        Could not read the vault. Check that your node is running and the network is right, then reload.
      </p>
    );
  if (!rows.length)
    return (
      <p>
        Nothing has been forged yet. <Link href="/forge">Forge the first strategy.</Link>
      </p>
    );

  return (
    <div>
      <div className="register-cols" aria-hidden="true">
        <span>Mark</span>
        <span>Strategy</span>
        <span>Rules</span>
        <span className="r">Held value</span>
        <span className="r">Result</span>
      </div>
      <ul className="register">
        {rows.map(({ s, tvl }) => (
          <li key={s.id}>
            <Link href={`/strategy/${s.id}`} className="register-row">
              <Hallmark hash={s.hallmark} isCopy={s.isCopy} size="sm" />
              <div>
                <div className="register-name head">Strategy {s.id}</div>
                <div className="register-sub">
                  <span>
                    Smith <span className="num">{shortAddress(s.smith)}</span>
                  </span>
                  {s.isCopy && <span className="copy">Copy</span>}
                  {s.retired && <span>Retired</span>}
                  {s.parent > 0n && <span>Reforged from {s.parent.toString()}</span>}
                </div>
              </div>
              <div className="register-rules">{summary(s.config)}</div>
              <div className="register-value num r">
                {tvl === null ? "No price" : fmtUsdc(tvl, true)}
                <small>at oracle price</small>
              </div>
              <div className="register-result r">
                <Result s={s} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
