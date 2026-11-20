"use client";

import { useState } from "react";
import { erc20Abi, formatEther, formatUnits } from "viem";
import { useConnect, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { vaultAbi } from "@poolsmith/abi";
import { ETH_ICON, M, USDC_ICON } from "../ui";
import { useStale } from "../Shell";
import { AUDIT, num, trim, usd } from "@/lib/copy";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct, fmtSignedPct } from "@/lib/format";
import { estimateExit } from "@/lib/exit";
import { useBalances, useCanBatch, useDeployment, useEthUsd, useMarket, usePositions, useUsdcAllowance, useAccountIn } from "@/lib/hooks";
import { parseEth } from "@/lib/amounts";
import { ORACLE_DEVIATION } from "@/lib/pushed";
import { ROYALTY_GRACE_AGE } from "@/lib/oracle";
import { strategyAssets } from "@/lib/liquidity";
import { maxDepositWei, quoteDeposit, withdrawPreview } from "@/lib/position";
import { minusBps, slippageBps } from "@/lib/slippage";
import { useTx } from "@/lib/tx-provider";
import type { StrategyView } from "@/lib/stats";

function PriceProtection({ slip, setSlip }: { slip: string; setSlip: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="setrow">
        <span className="note">Price protection {slip}%</span>
        <button className="link note" onClick={() => setOpen((o) => !o)}>
          {open ? "Done" : "Change"}
        </button>
      </div>
      {open ? (
        <div className="slipbox">
          <div className="shares">
            {/* The prototype's three presets: small steps, since one rebalance or a few swaps move the mix by about that much. The lib accepts 0.1% to 50%. */}
            {["0.1", "0.5", "1"].map((v) => (
              <button key={v} onClick={() => setSlip(v)} aria-pressed={slip === v}>
                {v}%
              </button>
            ))}
          </div>
          <p className="note" style={{ marginTop: "var(--s1)" }}>
            Cancels the transaction if ETH moves more than this first.
          </p>
        </div>
      ) : null}
    </>
  );
}

function usePrimary() {
  const { isConnected } = useWallet();
  const { wrongChain } = useDeployment();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const connectBtn = (
    <button className="btn primary block" onClick={() => connect({ connector: connectors[0] })}>
      Connect wallet
    </button>
  );
  const switchBtn = (
    <button className="btn primary block" onClick={() => switchChain({ chainId: defaultChainId })}>
      Switch to {chainById(defaultChainId)?.name}
    </button>
  );
  return { isConnected, wrongChain, connectBtn, switchBtn };
}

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
  return <DepositTab view={view} tabs={tabs} />;
}

function PushedNote({ gap }: { gap: number | null | undefined }) {
  if (gap === null || gap === undefined) return null;
  return (
    <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>
      Paused: the pool price is {fmtSignedPct(gap * 100)} off the oracle (over {fmtPct(ORACLE_DEVIATION * 100)}). It should settle in a few blocks.
    </p>
  );
}

function DepositTab({ view, tabs }: { view: StrategyView; tabs: React.ReactNode }) {
  const s = view.strategy;
  const { deployment, chainId } = useDeployment();
  const { isConnected, wrongChain, connectBtn, switchBtn } = usePrimary();
  const market = useMarket();
  const usdPrice = useEthUsd();
  const bal = useBalances();
  const allowance = useUsdcAllowance();
  const batch = useCanBatch();
  const { run, pendingKind } = useTx();
  // The prototype's starting amount; the person is expected to change it.
  const [ethAmt, setEthAmt] = useState("0.5");
  const [slip, setSlip] = useState("0.5");

  const m = market.data;
  const assets = m ? strategyAssets(s, m.sqrtPool) : null;
  const bps = slippageBps(slip) ?? 50;
  const wei = parseEth(ethAmt);
  const depOk = wei !== null && wei > 0n;
  const quote = m && assets && depOk ? quoteDeposit(s, assets, m.price, wei!, bps) : null;
  const usdcNeed = quote ? quote.usdcNeeded : 0;
  const ethBad = isConnected && depOk && bal.eth !== undefined && wei! > bal.eth;
  const usdcBad = isConnected && !!quote && bal.usdc !== undefined && usdcNeed > Number(bal.usdc);
  const anyApprove = !!quote && (allowance.data ?? 0n) < quote.max1;
  const batchKnown = batch !== undefined;
  const needApproveStep = anyApprove && batch === false;
  const busy = pendingKind !== null;
  const pushed = !!m?.poolLooksPushed;

  const approveCall = deployment && quote ? { address: deployment.usdc, abi: erc20Abi, functionName: "approve", args: [deployment.vault, quote.max1] } : null;
  const depositCall =
    deployment && quote ? { address: deployment.vault, abi: vaultAbi, functionName: "deposit", args: [BigInt(s.id), quote.max1, quote.minShares], value: wei! } : null;

  const money = `${trim(Number(formatEther(wei ?? 0n)))} ETH and ${num(usdcNeed / 1e6, 2)} USDC`;

  const submitApprove = () =>
    approveCall &&
    run({ kind: "approve", chainId, calls: [approveCall], pending: "Approving USDC.", ok: "USDC approved. Now deposit.", fail: "Approval failed." });
  const submitDeposit = () =>
    depositCall &&
    run({
      kind: "deposit",
      chainId,
      calls: anyApprove && approveCall ? [approveCall, depositCall] : [depositCall],
      pending: anyApprove ? "Approving USDC and depositing." : "Depositing.",
      ok: `Deposited ${money}.`,
      fail: "Deposit failed, likely because ETH moved past your price protection.",
    });

  let cta;
  if (!isConnected) cta = connectBtn;
  else if (wrongChain) cta = switchBtn;
  else if (!depOk) cta = <button className="btn primary block" disabled>Enter an amount</button>;
  else if (assets && (assets.eth <= 0 || assets.usdc <= 0)) cta = <button className="btn primary block" disabled>Can&apos;t match this strategy&apos;s mix</button>;
  else if (ethBad || usdcBad) cta = <button className="btn primary block" disabled>Not enough {ethBad ? "ETH" : "USDC"}</button>;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else if (anyApprove && !batchKnown) cta = <button className="btn primary block" disabled>Deposit</button>;
  else if (needApproveStep) cta = <button className="btn primary block" disabled={pushed || !quote} onClick={() => void submitApprove()}>Approve USDC</button>;
  else cta = <button className="btn primary block" disabled={pushed || !quote} onClick={() => void submitDeposit()}>Deposit</button>;

  const steps =
    isConnected && depOk && !wrongChain && quote && batchKnown ? (
      batch ? (
        anyApprove ? (
          <p className="note" style={{ marginBottom: "var(--s1)" }}>One confirmation: approve and deposit.</p>
        ) : null
      ) : (
        <p className="steps2">
          <span aria-current={needApproveStep ? "step" : undefined}>1. Approve USDC</span>
          <span aria-current={needApproveStep ? undefined : "step"}>2. Deposit</span>
        </p>
      )
    ) : null;

  return (
    <>
      {tabs}
      <PriceProtection slip={slip} setSlip={setSlip} />
      <div className={`tokin${ethBad ? " bad" : ""}`}>
        <div className="tr">
          <input id="eth" inputMode="decimal" autoComplete="off" aria-label="ETH to deposit" value={ethAmt} onChange={(e) => setEthAmt(e.target.value)} />
          <span className="chip">{ETH_ICON}ETH</span>
        </div>
        <div className="br">
          <span className="note">{depOk && usdPrice ? usd(Number(formatEther(wei!)) * usdPrice) : "$0"}</span>
          {isConnected ? (
            <span className="note">
              Balance <span className="nn">{bal.eth !== undefined ? Number(formatEther(bal.eth)).toFixed(4) : "…"}</span>{" "}
              <button
                className="link note"
                disabled={!assets || bal.eth === undefined || bal.usdc === undefined}
                onClick={() => assets && bal.eth !== undefined && bal.usdc !== undefined && setEthAmt(trim(Number(formatEther(maxDepositWei(bal.eth, bal.usdc, assets)))))}
              >
                Max
              </button>
            </span>
          ) : null}
        </div>
      </div>
      <div className="plus" aria-hidden="true">+</div>
      <div className={`tokin calc${usdcBad ? " bad" : ""}`}>
        <div className="tr">
          <span className="amt">{quote ? num(usdcNeed / 1e6, 2) : "0"}</span>
          <span className="chip">{USDC_ICON}USDC</span>
        </div>
        <div className="br">
          <span className="note">Matched to your ETH</span>
          {isConnected ? (
            <span className="note">
              Balance <span className="nn">{bal.usdc !== undefined ? num(Number(formatUnits(bal.usdc, 6)), 2) : "…"}</span>
            </span>
          ) : null}
        </div>
      </div>
      {quote ? (
        <div className="sumrows">
          <div className="sumrow"><span>You put in</span><span><M>{money.replace(" and ", " + ")}</M></span></div>
          <div className="sumrow"><span>At most, with price protection</span><span><M>{`${num(Number(quote.max1) / 1e6, 2)} USDC`}</M></span></div>
          <div className="sumrow total"><span>Total you put in</span><span><M>{usd(quote.worth)}</M></span></div>
        </div>
      ) : null}
      {ethBad || usdcBad ? (
        <p className="msg" style={{ marginBottom: "var(--s2)" }}>
          This wallet has {ethBad ? `${Number(formatEther(bal.eth ?? 0n)).toFixed(4)} ETH` : `${num(Number(formatUnits(bal.usdc ?? 0n, 6)), 2)} USDC`}.
        </p>
      ) : null}
      <PushedNote gap={pushed ? m?.poolGap : null} />
      {steps}
      {cta}
      <p className="note" style={{ marginTop: "var(--s1)" }}>Withdraw any time. {AUDIT}</p>
    </>
  );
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
