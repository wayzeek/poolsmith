"use client";

import { useMemo, useState } from "react";
import { erc20Abi, formatEther, formatUnits } from "viem";
import { useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { useWallet } from "@/lib/wallet";
import { M } from "../ui";
import { num, trim, usd } from "@/lib/copy";
import { useBalances, useCanBatch, useDeployment, useEthUsd, useMarket, useZapPools, useZapperAllowance } from "@/lib/hooks";
import { inputAmount, parseEth, parseUsdc } from "@/lib/amounts";
import { GAS_RESERVE_WEI } from "@/lib/position";
import { useSlippage } from "@/lib/slippage-setting";
import { useTx } from "@/lib/tx-provider";
import { fmtPct } from "@/lib/format";
import { DEPOSIT_AUTH_TYPES, authDomain, depositAuth, newNonce } from "@/lib/zap-auth";
import { signPermit } from "@/lib/sign-permit";
import { depositSteps, payRoute, promptsNote, stepLine } from "@/lib/signing";
import { isQuote, quoteZap } from "@/lib/zap";
import type { StrategyView } from "@/lib/stats";
import { SlippageSettings, PushedNote, TokenBox, usePrimary, zapperCallAbi, type PayToken } from "./panel-parts";

// Empty until the depositor types an amount: a prefilled size would be a guess about their money.
const DEFAULTS = { usdc: "", eth: "" };

/**
 * The deposit form: one amount in ETH or USDC. The typed amount is the most that is ever spent: part of it is swapped into the strategy's
 * other token (through Poolsmith's pool where it can, a plain ETH/USDC pool for the rest), the vault takes both in the
 * strategy's mix, and whatever is left over comes straight back.
 */
export function SingleDeposit({ view, tabs }: { view: StrategyView; tabs: React.ReactNode }) {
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
  const sl = useSlippage();
  const slip = sl.text;

  const [token, setToken] = useState<PayToken>("USDC");
  const mode = token === "USDC" ? "usdc" : "eth";
  const isUsdc = token === "USDC";
  const text = amounts[mode];
  const setText = (v: string) => setAmounts((a) => ({ ...a, [mode]: v }));
  const m = market.data;
  const bps = sl.bps;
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

  // How the USDC reaches the zapper decides how many prompts the wallet shows; see lib/signing.ts.
  const needApprove = isUsdc && !!quote && (allowance.data ?? 0n) < amountIn!;
  const route = payRoute({ isUsdc, allowanceEnough: !needApprove, canBatch: batch });

  const ethText = quote ? trim(quote.eth / 1e18) : "0";
  const usdcText = quote ? num(quote.usdc / 1e6, 2) : "0";
  const money = `${ethText} ETH and ${usdcText} USDC`;
  const typed = isUsdc ? `${num(Number(formatUnits(amountIn ?? 0n, 6)), 2)} USDC` : `${trim(Number(formatEther(amountIn ?? 0n)))} ETH`;

  const submitDeposit = () => {
    if (!deployment || !address || !quote || amountIn === null || !route) return;
    const { zapper, vault, usdc } = deployment;
    const steps = depositSteps(route, typed);
    return run({
      kind: "deposit",
      chainId,
      // Signatures are asked for here, once the run starts, so a refusal reads like any refused transaction.
      calls: async (say) => {
        let at = 0;
        // A wallet that cannot batch signs a permit for exactly this amount instead of sending an approval first.
        let permit;
        if (route === "permit") {
          say(stepLine(steps, at++));
          permit = await signPermit(config, { token: usdc, owner: address, spender: zapper, value: amountIn, chainId });
        }
        say(stepLine(steps, at++));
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
        say(stepLine(steps, at));
        if (permit) return [{ address: zapper, abi: zapperCallAbi, functionName: "zapDepositWithPermit", args: [auth, signature, amountIn, quote.route, permit] }];
        const zap = {
          address: zapper,
          abi: zapperCallAbi,
          functionName: "zapDeposit",
          args: [auth, signature, amountIn, quote.route],
          value: isUsdc ? undefined : amountIn,
        };
        return route === "batch" ? [{ address: usdc, abi: erc20Abi, functionName: "approve", args: [zapper, amountIn] }, zap] : [zap];
      },
      batchStep: stepLine(steps, steps.length - 1),
      pending: route === "permit" ? "Swapping and depositing." : route === "batch" ? "Approving USDC, swapping and depositing." : "Swapping and depositing.",
      ok: `Deposited about ${money}.`,
      fail: "Deposit failed, likely because the price moved past your max slippage.",
    });
  };

  const failure = result && !isQuote(result) ? result.failure : null;
  const costly = !!quote && !quote.withinProtection;

  let cta;
  if (!isConnected) cta = connectBtn;
  else if (wrongChain) cta = switchBtn;
  else if (!hasAmount) cta = <button className="btn primary block" disabled>Enter an amount</button>;
  else if (tooMuch) cta = <button className="btn primary block" disabled>Insufficient {isUsdc ? "USDC" : "ETH"} balance</button>;
  else if (failure === "no-mix") cta = <button className="btn primary block" disabled>Can&apos;t match this strategy&apos;s mix</button>;
  else if (!quote) cta = <button className="btn primary block" disabled>{failure ? "Deposit" : "Reading the pools…"}</button>;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else cta = <button className="btn primary block" disabled={pushed || costly || !route} onClick={() => void submitDeposit()}>Deposit</button>;

  const note =
    isConnected && quote && !wrongChain && route ? (
      <p className="note" style={{ marginBottom: "var(--s1)" }}>{promptsNote(depositSteps(route, typed))}</p>
    ) : null;

  // A share of the balance; in ETH, the gas reserve stays behind so the deposit can still be paid for.
  const pctAmount = (pct: number) => {
    if (balance === undefined) return;
    const spendable = isUsdc ? balance : balance > GAS_RESERVE_WEI ? balance - GAS_RESERVE_WEI : 0n;
    const part = (spendable * BigInt(pct)) / 100n;
    setText(inputAmount(part, isUsdc ? 6 : 18));
  };
  const typedUsd = hasAmount ? (isUsdc ? Number(amountIn) / 1e6 : Number(formatEther(amountIn!)) * (usdPrice ?? 0)) : null;

  return (
    <>
      {tabs}
      <SlippageSettings />
      <TokenBox
        id="single"
        label="You deposit"
        token={token}
        onToken={setToken}
        value={text}
        onChange={setText}
        bad={tooMuch}
        usd={typedUsd !== null && (isUsdc || usdPrice) ? usd(typedUsd, 2) : null}
        balance={isConnected ? (balance === undefined ? "…" : `${isUsdc ? num(Number(formatUnits(balance, 6)), 2) : Number(formatEther(balance)).toFixed(4)} ${token}`) : null}
        onPct={isConnected && balance !== undefined ? pctAmount : undefined}
      />
      {quote ? (
        <div className="sumrows">
          <div className="sumrow"><span>You pay at most</span><span><M>{typed}</M></span></div>
          <div className="sumrow"><span>You deposit about</span><span><M>{`${ethText} ETH + ${usdcText} USDC`}</M></span></div>
          <div className="sumrow"><span>At least, with max slippage</span><span><M>{`${trim(Number(quote.minEth) / 1e18)} ETH + ${num(Number(quote.minUsdc) / 1e6, 2)} USDC`}</M></span></div>
          <div className="sumrow"><span>Cost of swapping</span><span><M>{`about ${fmtPct(quote.cost * 100)}%`}</M></span></div>
          <div className="sumrow total"><span>Total you put in</span><span><M>{usd(isUsdc ? Number(amountIn) / 1e6 : Number(formatEther(amountIn!)) * (usdPrice ?? 0))}</M></span></div>
        </div>
      ) : (
        <div style={{ height: "var(--s3)" }} />
      )}
      {hasAmount && !quote && !failure && pools.isFetched && !pools.data ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>Can&apos;t read the pools right now. Try again in a moment.</p>
      ) : null}
      {failure === "no-depth" ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>The pools can&apos;t swap that much at a fair price. Try a smaller amount.</p>
      ) : null}
      {costly ? (
        <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>
          Swapping this much costs about {fmtPct(quote!.cost * 100)}%, more than your max slippage of {slip}%. Deposit less or raise max slippage.
        </p>
      ) : null}
      {tooMuch ? (
        <p className="msg" style={{ marginBottom: "var(--s2)" }}>
          This wallet has {isUsdc ? `${num(Number(formatUnits(bal.usdc ?? 0n, 6)), 2)} USDC` : `${Number(formatEther(bal.eth ?? 0n)).toFixed(4)} ETH`}.
        </p>
      ) : null}
      <PushedNote gap={pushed ? m?.poolGap : null} />
      {note}
      {cta}
    </>
  );
}
