"use client";

import { useMemo, useState } from "react";
import { erc20Abi, formatEther, formatUnits } from "viem";
import { useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { useWallet } from "@/lib/wallet";
import { vaultAbi, zapperAbi } from "@poolsmith/abi";
import { ETH_ICON, M, USDC_ICON } from "../ui";
import { AUDIT, num, trim, usd } from "@/lib/copy";
import { useBalances, useCanBatch, useDeployment, useEthUsd, useMarket, useZapPools, useZapperAllowance } from "@/lib/hooks";
import { parseEth, parseUsdc } from "@/lib/amounts";
import { GAS_RESERVE_WEI } from "@/lib/position";
import { minusBps, slippageBps } from "@/lib/slippage";
import { useTx } from "@/lib/tx-provider";
import { fmtPct } from "@/lib/format";
import { DEPOSIT_AUTH_TYPES, authDomain, depositAuth, newNonce } from "@/lib/zap-auth";
import { isQuote, quoteZap } from "@/lib/zap";
import type { StrategyView } from "@/lib/stats";
import { PriceProtection, PushedNote, usePrimary } from "./panel-parts";

/** The vault's custom errors, so a revert that happens inside the vault still reads by name when the zapper is called. */
const zapDepositAbi = [...zapperAbi, ...vaultAbi.filter((x) => x.type === "error")] as const;

const DEFAULTS = { usdc: "100", eth: "0.05" };

/**
 * Paying with one token. The typed amount is the most that is ever spent: part of it is swapped into the strategy's
 * other token (through Poolsmith's pool where it can, a plain ETH/USDC pool for the rest), the vault takes both in the
 * strategy's mix, and whatever is left over comes straight back.
 */
export function SingleDeposit({ view, tabs, picker, mode }: { view: StrategyView; tabs: React.ReactNode; picker: React.ReactNode; mode: "usdc" | "eth" }) {
  const s = view.strategy;
  const config = useConfig();
  const { address } = useWallet();
  const { deployment, chainId } = useDeployment();
  const { isConnected, wrongChain, connectBtn, switchBtn } = usePrimary();
  const market = useMarket();
  const pools = useZapPools();
  const usdPrice = useEthUsd();
  const bal = useBalances();
  const allowance = useZapperAllowance();
  const batch = useCanBatch();
  const { run, pendingKind } = useTx();
  const [amounts, setAmounts] = useState(DEFAULTS);
  const [slip, setSlip] = useState("0.5");

  const isUsdc = mode === "usdc";
  const text = amounts[mode];
  const setText = (v: string) => setAmounts((a) => ({ ...a, [mode]: v }));
  const m = market.data;
  const bps = slippageBps(slip) ?? 50;
  const amountIn = isUsdc ? parseUsdc(text) : parseEth(text);
  const hasAmount = amountIn !== null && amountIn > 0n;
  const balance = isUsdc ? bal.usdc : bal.eth;
  const tooMuch = isConnected && hasAmount && balance !== undefined && amountIn! > balance;
  const busy = pendingKind !== null;
  const pushed = !!m?.poolLooksPushed;

  const result = useMemo(() => {
    if (!m || !m.hasOracle || !pools.data || !hasAmount) return null;
    return quoteZap({ s, pools: pools.data, price: m.price, priceX96: m.priceX96, mode, amountIn: amountIn!, slipBps: bps });
  }, [s, m, pools.data, mode, amountIn, hasAmount, bps]);
  const quote = result && isQuote(result) ? result : null;

  const needApprove = isUsdc && !!quote && (allowance.data ?? 0n) < amountIn!;
  const needApproveStep = needApprove && batch === false;
  const batchKnown = batch !== undefined;

  const approveCall = deployment && hasAmount && isUsdc ? { address: deployment.usdc, abi: erc20Abi, functionName: "approve", args: [deployment.zapper, amountIn!] } : null;

  const ethText = quote ? trim(quote.eth / 1e18) : "0";
  const usdcText = quote ? num(quote.usdc / 1e6, 2) : "0";
  const money = `${ethText} ETH and ${usdcText} USDC`;
  const typed = isUsdc ? `${num(Number(formatUnits(amountIn ?? 0n, 6)), 2)} USDC` : `${trim(Number(formatEther(amountIn ?? 0n)))} ETH`;

  const submitApprove = () =>
    approveCall && run({ kind: "approve", chainId, calls: [approveCall], pending: "Approving USDC.", ok: "USDC approved. Now deposit.", fail: "Approval failed." });

  const submitDeposit = () => {
    if (!deployment || !address || !quote || amountIn === null) return;
    const { zapper, vault, usdc } = deployment;
    return run({
      kind: "deposit",
      chainId,
      // The signature is asked for here, once the run starts, so a refusal reads like any refused transaction.
      calls: async () => {
        const auth = depositAuth({
          strategyId: s.id,
          zapper,
          usdc: isUsdc ? usdc : null,
          amountIn,
          minEth: quote.minEth,
          minUsdc: quote.minUsdc,
          nonce: newNonce(),
          nowSeconds: Date.now() / 1000,
        });
        const signature = await signTypedData(config, {
          account: address,
          domain: authDomain(chainId, vault),
          types: DEPOSIT_AUTH_TYPES,
          primaryType: "DepositAuthorization",
          message: auth,
        });
        const zap = {
          address: zapper,
          abi: zapDepositAbi,
          functionName: "zapDeposit",
          args: [auth, signature, amountIn, quote.route],
          value: isUsdc ? undefined : amountIn,
        };
        return needApprove && approveCall ? [approveCall, zap] : [zap];
      },
      pending: needApprove ? "Approving USDC, swapping and depositing." : "Swapping and depositing.",
      ok: `Deposited about ${money}.`,
      fail: "Deposit failed, likely because the price moved past your price protection.",
    });
  };

  const failure = result && !isQuote(result) ? result.failure : null;
  const costly = !!quote && !quote.withinProtection;

  let cta;
  if (!isConnected) cta = connectBtn;
  else if (wrongChain) cta = switchBtn;
  else if (!hasAmount) cta = <button className="btn primary block" disabled>Enter an amount</button>;
  else if (tooMuch) cta = <button className="btn primary block" disabled>Not enough {isUsdc ? "USDC" : "ETH"}</button>;
  else if (failure === "no-mix") cta = <button className="btn primary block" disabled>Can&apos;t match this strategy&apos;s mix</button>;
  else if (!quote) cta = <button className="btn primary block" disabled>{failure ? "Deposit" : "Reading the pools…"}</button>;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else if (needApprove && !batchKnown) cta = <button className="btn primary block" disabled>Deposit</button>;
  else if (needApproveStep) cta = <button className="btn primary block" disabled={pushed || costly} onClick={() => void submitApprove()}>Approve USDC</button>;
  else cta = <button className="btn primary block" disabled={pushed || costly} onClick={() => void submitDeposit()}>Deposit</button>;

  const steps =
    isConnected && quote && !wrongChain && batchKnown && needApprove ? (
      batch ? (
        <p className="note" style={{ marginBottom: "var(--s1)" }}>One confirmation: approve, then sign and deposit.</p>
      ) : (
        <p className="steps2">
          <span aria-current={needApproveStep ? "step" : undefined}>1. Approve USDC</span>
          <span aria-current={needApproveStep ? undefined : "step"}>2. Deposit</span>
        </p>
      )
    ) : null;

  const maxAmount = () => {
    if (balance === undefined) return;
    if (isUsdc) return setText(formatUnits(balance, 6));
    const spare = balance > GAS_RESERVE_WEI ? balance - GAS_RESERVE_WEI : 0n;
    setText(trim(Number(formatEther(spare))));
  };

  return (
    <>
      {tabs}
      {picker}
      <PriceProtection slip={slip} setSlip={setSlip} />
      <div className={`tokin${tooMuch ? " bad" : ""}`}>
        <div className="tr">
          <input id="single" inputMode="decimal" autoComplete="off" aria-label={isUsdc ? "USDC to deposit" : "ETH to deposit"} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="chip">{isUsdc ? USDC_ICON : ETH_ICON}{isUsdc ? "USDC" : "ETH"}</span>
        </div>
        <div className="br">
          <span className="note">
            {hasAmount ? (isUsdc ? usd(Number(formatUnits(amountIn!, 6)), 2) : usdPrice ? usd(Number(formatEther(amountIn!)) * usdPrice) : "$0") : "$0"}
          </span>
          {isConnected ? (
            <span className="note">
              Balance <span className="nn">{balance === undefined ? "…" : isUsdc ? num(Number(formatUnits(balance, 6)), 2) : Number(formatEther(balance)).toFixed(4)}</span>{" "}
              <button className="link note" disabled={balance === undefined} onClick={maxAmount}>
                Max
              </button>
            </span>
          ) : null}
        </div>
      </div>
      {quote ? (
        <div className="sumrows">
          <div className="sumrow"><span>You pay at most</span><span><M>{typed}</M></span></div>
          <div className="sumrow"><span>You deposit about</span><span><M>{`${ethText} ETH + ${usdcText} USDC`}</M></span></div>
          <div className="sumrow"><span>At least, with price protection</span><span><M>{`${trim(Number(quote.minEth) / 1e18)} ETH + ${num(Number(quote.minUsdc) / 1e6, 2)} USDC`}</M></span></div>
          <div className="sumrow"><span>Cost of swapping</span><span><M>{`about ${fmtPct(quote.cost * 100)}%`}</M></span></div>
          <div className="sumrow total"><span>Total you put in</span><span><M>{usd(isUsdc ? Number(amountIn) / 1e6 : Number(formatEther(amountIn!)) * (usdPrice ?? 0))}</M></span></div>
        </div>
      ) : null}
      {hasAmount && !quote && !failure && pools.isFetched && !pools.data ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>Can&apos;t read the pools right now. Try again in a moment.</p>
      ) : null}
      {failure === "no-depth" ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>The pools can&apos;t swap that much at a fair price. Try a smaller amount.</p>
      ) : null}
      {costly ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>
          Swapping this much costs about {fmtPct(quote!.cost * 100)}%, more than your price protection of {slip}%. Deposit less or raise price protection.
        </p>
      ) : null}
      {tooMuch ? (
        <p className="msg" style={{ marginBottom: "var(--s2)" }}>
          This wallet has {isUsdc ? `${num(Number(formatUnits(bal.usdc ?? 0n, 6)), 2)} USDC` : `${Number(formatEther(bal.eth ?? 0n)).toFixed(4)} ETH`}.
        </p>
      ) : null}
      <PushedNote gap={pushed ? m?.poolGap : null} />
      {steps}
      {cta}
      <p className="note" style={{ marginTop: "var(--s1)" }}>
        Part of your {isUsdc ? "USDC is swapped to ETH" : "ETH is swapped to USDC"} first, through Poolsmith&apos;s pool where it can and a plain ETH/USDC pool for the rest. Anything left over comes back to you. Withdraw any time. {AUDIT}
      </p>
    </>
  );
}
