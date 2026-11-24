"use client";

import { useState } from "react";
import { useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { useWallet } from "@/lib/wallet";
import { vaultAbi } from "@poolsmith/abi";
import { ETH_ICON, M, USDC_ICON } from "../ui";
import { useStale } from "../Shell";
import { usd } from "@/lib/copy";
import { estimateExit } from "@/lib/exit";
import { useDeployment, useMarket, usePositions, useAccountIn, useFeedHeartbeat, useZapPools, REFRESH_MS } from "@/lib/hooks";
import { ROYALTY_GRACE_AGE, freshUntilLanding } from "@/lib/oracle";
import { inRangeLiquidity, strategyAssets } from "@/lib/liquidity";
import { withdrawPreview } from "@/lib/position";
import { minusBps, slippageBps } from "@/lib/slippage";
import { useTx } from "@/lib/tx-provider";
import { fmtPct } from "@/lib/format";
import { AUTH_VALID_SECONDS, WITHDRAW_AUTH_TYPES, authDomain, newNonce, withdrawAuth } from "@/lib/zap-auth";
import { isWithdrawQuote, quoteZapWithdraw } from "@/lib/zap";
import type { StrategyView } from "@/lib/stats";
import { PriceProtection, usePrimary, zapperCallAbi } from "./panel-parts";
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

/** What the withdrawal pays out in: one token through the zapper, or both straight from the vault. */
type Receive = "ETH" | "USDC" | "Both";

function WithdrawTab({ view, tabs, stale }: { view: StrategyView; tabs: React.ReactNode; stale: boolean }) {
  const s = view.strategy;
  const config = useConfig();
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  const { isConnected, wrongChain, connectBtn, switchBtn } = usePrimary();
  const market = useMarket();
  const pools = useZapPools();
  const heartbeat = useFeedHeartbeat();
  const account = useAccountIn(s.id, address);
  const positions = usePositions(address);
  const { run, pendingKind } = useTx();
  const [wd, setWd] = useState(50);
  const [slip, setSlip] = useState("0.5");
  const [receive, setReceive] = useState<Receive>("ETH");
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
  const single = receive !== "Both";
  const toUsdc = receive === "USDC";

  // This withdrawal's share of the strategy's active liquidity leaves the Poolsmith pool before the zapper swaps.
  const removedLiquidity = s.totalShares > 0n ? (inRangeLiquidity(s, m.sqrtPool) * Number(shares)) / Number(s.totalShares) : 0;
  const zapResult =
    single && est && pools.data && m.hasOracle
      ? quoteZapWithdraw({
          pools: pools.data,
          price: m.price,
          priceX96: m.priceX96,
          // The reading may be one refresh old, and the transaction may land as late as the authorisation's deadline.
          oracleFresh: freshUntilLanding(m.staleness, heartbeat, REFRESH_MS / 1000 + AUTH_VALID_SECONDS),
          output: toUsdc ? "usdc" : "eth",
          payout0: est.payout0,
          payout1: est.payout1,
          removedLiquidity,
          slipBps: bps,
        })
      : null;
  const zq = zapResult && isWithdrawQuote(zapResult) ? zapResult : null;
  const zapFailure = zapResult && !isWithdrawQuote(zapResult) ? zapResult.failure : null;
  const costly = !!zq && !zq.withinProtection;
  const unit = toUsdc ? "USDC" : "ETH";
  const fmtOut = (raw: number) => (toUsdc ? (raw / 1e6).toFixed(2) : (raw / 1e18).toFixed(4));

  const withdrawBoth = () =>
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

  const withdrawOne = () => {
    if (!deployment || !address || !zq) return;
    const { zapper, vault, usdc } = deployment;
    return run({
      kind: "withdraw",
      chainId,
      // The signature is asked for once the run starts, so a refusal reads like any refused transaction.
      calls: async () => {
        const auth = withdrawAuth({
          strategyId: s.id,
          shares,
          usdc: toUsdc ? usdc : null,
          minOut: zq.minOut,
          recipient: address,
          zapper,
          nonce: newNonce(),
          nowSeconds: Date.now() / 1000,
        });
        const signature = await signTypedData(config, {
          account: address,
          domain: authDomain(chainId, vault),
          types: WITHDRAW_AUTH_TYPES,
          primaryType: "WithdrawAuthorization",
          message: auth,
        });
        return [{ address: zapper, abi: zapperCallAbi, functionName: "zapWithdraw", args: [auth, signature, zq.route] }];
      },
      pending: "Withdrawing and swapping.",
      ok: `Withdrew about ${fmtOut(zq.out)} ${unit}. It is in your wallet.`,
      fail: "Withdrawal failed.",
    });
  };

  let notice: string | null = null;
  if (single && est) {
    if (!m.hasOracle) notice = "One-token withdrawals need the price feed. Choose Both to withdraw now.";
    else if (zapFailure) notice = "The pools can't swap that much at a fair price. Withdraw less, or choose Both.";
    else if (costly) notice = `Swapping this much costs about ${fmtPct(zq!.cost * 100)}%, more than your price protection of ${slip}%. Withdraw less, raise price protection, or choose Both.`;
    else if (!zq && pools.isFetched && !pools.data) notice = "Can't read the pools right now. Try again in a moment, or choose Both.";
  }

  let cta;
  if (wrongChain) cta = switchBtn;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else if (!single) cta = <button className="btn primary block" disabled={!prev} onClick={() => void withdrawBoth()}>{`Withdraw ${wd}%`}</button>;
  else if (!zq) cta = <button className="btn primary block" disabled>{est && m.hasOracle && pools.isLoading ? "Reading the pools…" : `Withdraw ${wd}%`}</button>;
  else cta = <button className="btn primary block" disabled={costly} onClick={() => void withdrawOne()}>{`Withdraw ${wd}%`}</button>;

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
      <div className="field" role="group" aria-labelledby="receive-in">
        <span className="lbl" id="receive-in">Receive in</span>
        <div className="shares">
          {(["ETH", "USDC", "Both"] as const).map((v) => (
            <button key={v} onClick={() => setReceive(v)} aria-pressed={receive === v}>
              {v}
            </button>
          ))}
        </div>
      </div>
      {!single && prev ? (
        <div className="sumrows">
          <div className="sumrow"><span>You receive</span><span className="tokpair">{ETH_ICON} <M>{`${prev.eth.toFixed(4)} ETH`}</M></span></div>
          <div className="sumrow"><span></span><span className="tokpair">{USDC_ICON} <M>{`${prev.usdc.toFixed(2)} USDC`}</M></span></div>
          <div className="sumrow"><span>At least, with price protection</span><span><M>{`${prev.minEth.toFixed(4)} ETH + ${prev.minUsdc.toFixed(2)} USDC`}</M></span></div>
          <div className="sumrow"><span>Worth about</span><span><M>{usd(prev.worth)}</M></span></div>
          <div className="sumrow"><span>Creator&apos;s cut</span><span><M>{usd(prev.cut, 2)}</M></span></div>
        </div>
      ) : null}
      {single && zq && prev ? (
        <div className="sumrows">
          <div className="sumrow"><span>You receive about</span><span className="tokpair">{toUsdc ? USDC_ICON : ETH_ICON} <M>{`${fmtOut(zq.out)} ${unit}`}</M></span></div>
          <div className="sumrow"><span>At least, with price protection</span><span><M>{`${fmtOut(Number(zq.minOut))} ${unit}`}</M></span></div>
          <div className="sumrow"><span>Cost of swapping</span><span><M>{`about ${fmtPct(zq.cost * 100)}%`}</M></span></div>
          <div className="sumrow"><span>Creator&apos;s cut</span><span><M>{usd(prev.cut, 2)}</M></span></div>
        </div>
      ) : null}
      {notice ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>{notice}</p>
      ) : null}
      {cta}
      <p className="note" style={{ marginTop: "var(--s1)" }}>
        {behind ? "Behind holding: no creator cut." : `Creator cut: ${view.strategy.config.royaltyE6 / 10_000}% of your gain.`}
        {single ? ` Your ${toUsdc ? "ETH is swapped to USDC" : "USDC is swapped to ETH"} on the way out.` : ""}
        {stale ? " Works even with a stale feed." : ""}
      </p>
    </>
  );
}
