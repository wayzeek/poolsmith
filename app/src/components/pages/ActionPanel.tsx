"use client";

import { useState } from "react";
import { useWallet } from "@/lib/wallet";
import { vaultAbi } from "@poolsmith/abi";
import { ETH_ICON, M, USDC_ICON } from "../ui";
import { useStale } from "../Shell";
import { usd } from "@/lib/copy";
import { estimateExit } from "@/lib/exit";
import { useDeployment, useMarket, usePositions, useAccountIn } from "@/lib/hooks";
import { ROYALTY_GRACE_AGE } from "@/lib/oracle";
import { strategyAssets } from "@/lib/liquidity";
import { withdrawPreview } from "@/lib/position";
import { minusBps, slippageBps } from "@/lib/slippage";
import { useTx } from "@/lib/tx-provider";
import type { StrategyView } from "@/lib/stats";
import { PriceProtection, PushedNote, usePrimary } from "./panel-parts";
import { SingleDeposit } from "./ZapDeposit";

export function ActionPanel({ view, initialTab }: { view: StrategyView; initialTab: "deposit" | "withdraw" }) {
  const [tab, setTab] = useState(initialTab);
  const stale = useStale();
  const { address } = useWallet();
  const positions = usePositions(address);
  const p = positions.data?.get(view.id) ?? null;
  const retired = view.status === "retired";

  const tabs = (
    <div className="tabs" role="tablist">
      {(["deposit", "withdraw"] as const).map((t) => (
        <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
          {t === "deposit" ? "Deposit" : "Withdraw"}
        </button>
      ))}
    </div>
  );

  if (tab === "withdraw") return <WithdrawTab view={view} tabs={tabs} stale={stale} />;
  if (retired || stale)
    return (
      <>
        {tabs}
        <p>{retired ? "Closed to new deposits." : "Deposits are paused until the price feed updates."}</p>
        <p className="muted" style={{ marginTop: "var(--s1)" }}>Withdrawals still work.</p>
        {p ? (
          <p style={{ marginTop: "var(--s3)" }}>
            <button className="btn quiet block" onClick={() => setTab("withdraw")}>
              Go to Withdraw
            </button>
          </p>
        ) : null}
      </>
    );
  return <SingleDeposit view={view} tabs={tabs} />;
}

function WithdrawTab({ view, tabs, stale }: { view: StrategyView; tabs: React.ReactNode; stale: boolean }) {
  const s = view.strategy;
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  const { isConnected, wrongChain, connectBtn, switchBtn } = usePrimary();
  const market = useMarket();
  const account = useAccountIn(s.id, address);
  const positions = usePositions(address);
  const { run, pendingKind } = useTx();
  const [wd, setWd] = useState(50);
  const [slip, setSlip] = useState("0.5");
  const p = positions.data?.get(view.id) ?? null;
  const a = account.data;
  const m = market.data;

  if (!isConnected)
    return (
      <>
        {tabs}
        <p className="muted" style={{ marginBottom: "var(--s3)" }}>Connect to see your position.</p>
        {connectBtn}
      </>
    );
  if (!p || !a || !m)
    return (
      <>
        {tabs}
        <p className="muted">{positions.isLoading ? "Reading your position…" : "Nothing to withdraw here."}</p>
      </>
    );

  const bps = slippageBps(slip) ?? 50;
  const shares = wd === 100 ? a.shares : (a.shares * BigInt(wd)) / 100n;
  const assets = strategyAssets(s, m.sqrtPool);
  const est = estimateExit(s, a, assets, m.price, shares, m.staleness > ROYALTY_GRACE_AGE);
  const min0 = est ? minusBps(est.payout0, bps) : null;
  const min1 = est ? minusBps(est.payout1, bps) : null;
  const busy = pendingKind !== null;
  const prev = est && min0 !== null && min1 !== null ? withdrawPreview(est, min0, min1) : null;
  const behind = p.have <= p.hold;
  const pushed = m.poolLooksPushed;

  const withdraw = () =>
    deployment &&
    address &&
    prev &&
    min0 !== null &&
    min1 !== null &&
    run({
      kind: "withdraw",
      chainId,
      calls: [{ address: deployment.vault, abi: vaultAbi, functionName: "withdraw", args: [BigInt(s.id), shares, min0, min1, address] }],
      pending: "Withdrawing.",
      ok: `Withdrew ${prev?.eth.toFixed(4)} ETH and ${prev?.usdc.toFixed(2)} USDC. They are in your wallet.`,
      fail: "Withdrawal failed.",
    });

  return (
    <>
      {tabs}
      <PriceProtection slip={slip} setSlip={setSlip} />
      <div className="field">
        <label htmlFor="wd">
          How much of your position: {wd}%
        </label>
        <input type="range" id="wd" min={1} max={100} value={wd} onChange={(e) => setWd(+e.target.value)} />
        <div className="shares">
          {[25, 50, 75, 100].map((v) => (
            <button key={v} onClick={() => setWd(v)} aria-pressed={wd === v}>
              {v}%
            </button>
          ))}
        </div>
      </div>
      {prev ? (
        <div className="sumrows">
          <div className="sumrow"><span>You receive</span><span className="tokpair">{ETH_ICON} <M>{`${prev.eth.toFixed(4)} ETH`}</M></span></div>
          <div className="sumrow"><span></span><span className="tokpair">{USDC_ICON} <M>{`${prev.usdc.toFixed(2)} USDC`}</M></span></div>
          <div className="sumrow"><span>At least, with price protection</span><span><M>{`${prev.minEth.toFixed(4)} ETH + ${prev.minUsdc.toFixed(2)} USDC`}</M></span></div>
          <div className="sumrow"><span>Worth about</span><span><M>{usd(prev.worth)}</M></span></div>
          <div className="sumrow"><span>Creator&apos;s cut</span><span><M>{usd(prev.cut, 2)}</M></span></div>
        </div>
      ) : null}
      <PushedNote gap={pushed ? m.poolGap : null} />
      {wrongChain ? (
        switchBtn
      ) : (
        <button className="btn primary block" disabled={busy || pushed || !prev} onClick={() => void withdraw()}>
          {busy ? "Confirming…" : `Withdraw ${wd}%`}
        </button>
      )}
      <p className="note" style={{ marginTop: "var(--s1)" }}>
        {behind ? "Behind holding: no creator cut." : `Creator cut: ${view.strategy.config.royaltyE6 / 10_000}% of your gain.`}{stale ? " Works even with a stale feed." : ""}
      </p>
    </>
  );
}
