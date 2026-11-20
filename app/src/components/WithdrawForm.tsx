"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { TxStatus } from "./TxStatus";
import { fmtEth, fmtSignedUsdc, resultTone, fmtUsdc } from "@/lib/format";
import { estimateExit } from "@/lib/exit";
import { useAccountIn, useDeployment, useMarket } from "@/lib/hooks";
import { PushedNotice } from "./PushedNotice";
import { strategyAssets, valueOf } from "@/lib/liquidity";
import type { StrategyData } from "@/lib/types";
import { useSend } from "@/lib/tx";
import { SLIPPAGE_RULE, minusBps, slippageBps } from "@/lib/slippage";

const toShares = (x: bigint) => Number(formatUnits(x, 18));

export function WithdrawForm({ strategy }: { strategy: StrategyData }) {
  const { address } = useAccount();
  const { deployment } = useDeployment();
  const account = useAccountIn(strategy.id, address);
  const market = useMarket();
  const [pct, setPct] = useState("100");
  const [slip, setSlip] = useState("5");
  const { state, run } = useSend();

  const a = account.data;
  const m = market.data;
  const assets = m ? strategyAssets(strategy, m.sqrtPool) : null;
  const pctNum = Number(pct);
  const pctOk = Number.isFinite(pctNum) && pctNum > 0 && pctNum <= 100;
  const shares = a && pctOk ? (pctNum === 100 ? a.shares : (a.shares * BigInt(Math.round(pctNum * 100))) / 10000n) : 0n;
  const unpriced = !m || m.staleness > 2_000_000;
  const est = a && m && assets ? estimateExit(strategy, a, assets, m.price, shares, unpriced) : null;
  const bps = slippageBps(slip);
  const slipOk = bps !== null;
  const min0 = est && bps !== null ? minusBps(est.payout0, bps) : null;
  const min1 = est && bps !== null ? minusBps(est.payout1, bps) : null;
  const minsOk = min0 !== null && min1 !== null;

  const heldNow = a && m ? Number(a.basis0) * m.price + Number(a.basis1) : null;
  const worthNow = a && m && assets && strategy.totalShares > 0n ? (Number(a.shares) / Number(strategy.totalShares)) * valueOf(assets, m.price) : null;
  const full = a && m && assets ? estimateExit(strategy, a, assets, m.price, a.shares, unpriced) : null;

  async function submit() {
    if (!deployment || !address || shares === 0n || !slipOk || min0 === null || min1 === null) return;
    await run(
      [
        {
          step: "Withdraw.",
          address: deployment.vault,
          abi: vaultAbi,
          functionName: "withdraw",
          args: [BigInt(strategy.id), shares, min0, min1, address],
        },
      ],
      "Withdrawn. The payout is in your wallet.",
    );
  }

  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Your position</h2>
      {!address ? (
        <p className="hint">Connect a wallet to see your deposit, your result against holding, and to withdraw.</p>
      ) : !a || a.shares === 0n ? (
        <>
          <p>You have no shares in this strategy.</p>
          {a && a.realised !== 0n && (
            <dl className="kv">
              <div>
                <dt>Realised result against holding</dt>
                <dd className={`num ${resultTone(a.realised)}`}>{fmtSignedUsdc(a.realised)}</dd>
              </div>
            </dl>
          )}
        </>
      ) : (
        <>
          <dl className="kv">
            <div>
              <dt>Shares</dt>
              <dd className="num">{toShares(a.shares).toFixed(4)}</dd>
            </div>
            <div>
              <dt>Basis, what you deposited</dt>
              <dd className="num">
                {fmtEth(a.basis0)} and {fmtUsdc(a.basis1)}
              </dd>
            </div>
            {heldNow !== null && worthNow !== null && (
              <>
                <div>
                  <dt>Holding that basis is worth</dt>
                  <dd className="num">{fmtUsdc(heldNow)}</dd>
                </div>
                <div>
                  <dt>Your position is worth</dt>
                  <dd className={`num ${Math.round(worthNow) >= Math.round(heldNow) ? "ahead" : "behind"}`}>{fmtUsdc(worthNow)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Realised so far against holding</dt>
              <dd className={`num ${resultTone(a.realised)}`}>{fmtSignedUsdc(a.realised)}</dd>
            </div>
            {full && (
              <div>
                <dt>Royalty if you withdrew everything now</dt>
                <dd className="num">{fmtUsdc(full.royalty)}</dd>
              </div>
            )}
          </dl>
          {full && full.royalty === 0 && Math.round(full.result) < 0 && (
            <p className="notice">You are behind holding, so the smith would earn nothing on a withdrawal now.</p>
          )}
          <h3>Withdraw</h3>
          <div className="field-row">
            <div className="field">
              <label htmlFor="wd-pct">Share of your position</label>
              <div className="input-unit">
                <input id="wd-pct" type="number" inputMode="decimal" min="0" max="100" step="any" value={pct} onChange={(e) => setPct(e.target.value)} />
                <span>%</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="wd-slip">Slippage tolerance</label>
              <div className="input-unit">
                <input id="wd-slip" type="number" inputMode="decimal" min="0.1" max="50" step="any" value={slip} onChange={(e) => setSlip(e.target.value)} />
                <span>%</span>
              </div>
              <p className={slipOk ? "hint" : "error"}>{slipOk ? "Each token has its own minimum, and a rebalance can shift the mix." : SLIPPAGE_RULE}</p>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[25, 50, 100].map((p) => (
              <button key={p} type="button" className="btn small quiet" onClick={() => setPct(String(p))}>
                {p}%
              </button>
            ))}
          </div>
          {est && (
            <dl className="kv" aria-live="polite">
              <div>
                <dt>Burns</dt>
                <dd className="num">{toShares(shares).toFixed(4)} shares</dd>
              </div>
              <div>
                <dt>Result against holding</dt>
                <dd className={`num ${resultTone(Math.round(est.result))}`}>{fmtSignedUsdc(Math.round(est.result))}</dd>
              </div>
              <div>
                <dt>Royalty to the smith</dt>
                <dd className="num">{fmtUsdc(Math.round(est.royalty))}</dd>
              </div>
              <div>
                <dt>Minimum you accept</dt>
                <dd className="num">
                  {minsOk ? `${fmtEth(min0)} and ${fmtUsdc(min1)}` : "Set a valid tolerance"}
                </dd>
              </div>
            </dl>
          )}
          <div className="field">
            <button className="btn" type="submit" disabled={shares === 0n || !slipOk || !minsOk || !!m?.poolLooksPushed || state.status === "working"}>
              Withdraw
            </button>
            <PushedNotice market={m} />
            <p className="hint">Figures are estimates at the oracle price. The vault settles the royalty at its own reading when you withdraw, in a later block than your last deposit.</p>
            <TxStatus state={state} />
          </div>
        </>
      )}
    </form>
  );
}
