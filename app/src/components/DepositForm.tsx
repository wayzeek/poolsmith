"use client";

import { useState } from "react";
import { erc20Abi, formatUnits, parseEther, parseUnits } from "viem";
import { useAccount, useBalance, useReadContract } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { TxStatus } from "./TxStatus";
import { fmtEth, fmtUsdc } from "@/lib/format";
import { useDeployment, useMarket } from "@/lib/hooks";
import { strategyAssets } from "@/lib/liquidity";
import type { StrategyData } from "@/lib/types";
import { useSend } from "@/lib/tx";
import { SLIPPAGE_RULE, minusBps, slippageBps } from "@/lib/slippage";
import { PushedNotice } from "./PushedNotice";

function parse(fn: () => bigint): bigint | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function DepositForm({ strategy }: { strategy: StrategyData }) {
  const { address } = useAccount();
  const { deployment, client, chainId } = useDeployment();
  const market = useMarket();
  const [eth, setEth] = useState("");
  const [usdc, setUsdc] = useState("");
  const [slip, setSlip] = useState("2");
  const { state, run } = useSend();
  const ethBal = useBalance({ address, chainId });
  const usdcBal = useReadContract({
    address: deployment?.usdc,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId,
    query: { enabled: !!address && !!deployment },
  });

  const wei = eth ? parse(() => parseEther(eth)) : null;
  const max1 = usdc ? parse(() => parseUnits(usdc, 6)) : null;
  const bps = slippageBps(slip);
  const assets = market.data ? strategyAssets(strategy, market.data.sqrtPool) : null;

  // Shares mint by liquidity fraction, so the scarcer side of the strategy's mix sets how many a deposit buys.
  let estShares: bigint | null = null;
  if (assets && wei !== null && max1 !== null && assets.eth > 0 && assets.usdc > 0) {
    const frac = Math.min(Number(wei) / assets.eth, Number(max1) / assets.usdc);
    estShares = Number.isFinite(frac) ? BigInt(Math.floor(frac * Number(strategy.totalShares))) : null;
  }
  const minShares = estShares !== null && bps !== null ? (estShares * BigInt(10_000 - bps)) / 10_000n : null;

  function matchMix() {
    if (!assets || wei === null || assets.eth === 0) return;
    const needed = (Number(wei) * assets.usdc) / assets.eth;
    const withRoom = minusBps(needed, 0);
    if (withRoom === null) return;
    setUsdc(formatUnits((withRoom * 105n) / 100n + 1n, 6));
  }

  async function submit() {
    if (!deployment || !client || wei === null || max1 === null || minShares === null) return;
    const calls = [];
    if (address) {
      const allowance = await client.readContract({
        address: deployment.usdc,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, deployment.vault],
      });
      if (allowance < max1)
        calls.push({
          step: "Approve USDC for the vault.",
          address: deployment.usdc,
          abi: erc20Abi,
          functionName: "approve",
          args: [deployment.vault, max1],
        });
    }
    calls.push({
      step: "Deposit.",
      address: deployment.vault,
      abi: vaultAbi,
      functionName: "deposit",
      args: [BigInt(strategy.id), max1, minShares],
      value: wei,
    });
    const ok = await run(calls, "Deposited. You can withdraw from the next block on.");
    if (ok) {
      setEth("");
      setUsdc("");
    }
  }

  const invalid = wei === null || max1 === null || wei === 0n || max1 === 0n || minShares === null || minShares === 0n;

  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2>Deposit</h2>
      {strategy.retired ? (
        <p className="notice warn">This strategy is retired and takes no new deposits. Withdrawals stay open.</p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="dep-eth">ETH</label>
            <input id="dep-eth" type="number" inputMode="decimal" min="0" step="any" value={eth} onChange={(e) => setEth(e.target.value)} />
            <p className="hint">{ethBal.data ? `You hold ${fmtEth(ethBal.data.value)}.` : "The ETH you send is the amount you offer."}</p>
          </div>
          <div className="field">
            <label htmlFor="dep-usdc">Most USDC to spend</label>
            <input id="dep-usdc" type="number" inputMode="decimal" min="0" step="any" value={usdc} onChange={(e) => setUsdc(e.target.value)} />
            <p className="hint">
              {usdcBal.data !== undefined ? `You hold ${fmtUsdc(usdcBal.data)}. ` : ""}Only the USDC the strategy&rsquo;s mix needs is taken, and unused ETH is refunded.{" "}
              <button type="button" className="btn small quiet" onClick={matchMix} disabled={!assets || !wei}>
                Match the strategy&rsquo;s mix
              </button>
            </p>
          </div>
          <div className="field">
            <label htmlFor="dep-slip">Slippage tolerance</label>
            <div className="input-unit">
              <input id="dep-slip" type="number" inputMode="decimal" min="0.1" max="50" step="any" value={slip} onChange={(e) => setSlip(e.target.value)} />
              <span>%</span>
            </div>
            <p className={bps === null ? "error" : "hint"} aria-live="polite">
              {bps === null
                ? SLIPPAGE_RULE
                : minShares !== null && estShares !== null
                ? `Expect about ${Number(formatUnits(estShares, 18)).toFixed(4)} shares. The vault reverts below ${Number(formatUnits(minShares, 18)).toFixed(4)}.`
                : "Enter both amounts to see the shares you would buy."}
            </p>
          </div>
          <div className="field">
            <PushedNotice market={market.data} />
            <button className="btn" type="submit" disabled={invalid || !address || !!market.data?.poolLooksPushed || state.status === "working"}>
              Deposit
            </button>
            {!address && <p className="hint">Connect a wallet to deposit.</p>}
            <TxStatus state={state} />
          </div>
        </>
      )}
    </form>
  );
}

