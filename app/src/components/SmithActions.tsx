"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { TxStatus } from "./TxStatus";
import { fmtEth, fmtUsdc } from "@/lib/format";
import { useDeployment } from "@/lib/hooks";
import type { StrategyData } from "@/lib/types";
import { useSend } from "@/lib/tx";

export function SmithActions({ strategy }: { strategy: StrategyData }) {
  const { address } = useAccount();
  const { deployment, client, chainId } = useDeployment();
  const { state, run } = useSend();
  const [confirm, setConfirm] = useState(false);
  const isSmith = !!address && address.toLowerCase() === strategy.smith.toLowerCase();

  const royalties = useQuery({
    queryKey: ["royalties", chainId, address],
    enabled: isSmith && !!client && !!deployment,
    refetchInterval: 15_000,
    queryFn: async () => {
      const [r0, r1] = await client!.readContract({
        address: deployment!.vault,
        abi: vaultAbi,
        functionName: "royaltiesOf",
        args: [address!],
      });
      return { r0, r1 };
    },
  });

  if (!isSmith || !deployment) return null;
  const r = royalties.data;
  const nothing = !r || (r.r0 === 0n && r.r1 === 0n);

  return (
    <section className="panel" aria-labelledby="smith-h">
      <h2 id="smith-h">Smith actions</h2>
      <p className="hint">You forged this strategy. Royalties accrue across all your strategies and you pull them when you choose.</p>
      <dl className="kv">
        <div>
          <dt>Royalties you can claim</dt>
          <dd className="num">{r ? `${fmtEth(r.r0)} and ${fmtUsdc(r.r1)}` : "Reading"}</dd>
        </div>
      </dl>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button
          className="btn"
          disabled={nothing || state.status === "working"}
          onClick={() =>
            run(
              [{ step: "Claim royalties.", address: deployment.vault, abi: vaultAbi, functionName: "claimRoyalties", args: [address!] }],
              "Royalties sent to your wallet.",
            )
          }
        >
          Claim royalties
        </button>
        {!strategy.retired &&
          (confirm ? (
            <>
              <button
                className="btn"
                disabled={state.status === "working"}
                onClick={() =>
                  run(
                    [{ step: "Retire the strategy.", address: deployment.vault, abi: vaultAbi, functionName: "retire", args: [BigInt(strategy.id)] }],
                    "Retired. The strategy takes no new deposits, and withdrawals stay open.",
                  ).then(() => setConfirm(false))
                }
              >
                Retire for good
              </button>
              <button className="btn quiet" onClick={() => setConfirm(false)}>
                Keep it open
              </button>
            </>
          ) : (
            <button className="btn quiet" onClick={() => setConfirm(true)}>
              Retire strategy
            </button>
          ))}
      </div>
      {confirm && <p className="notice warn">Retiring is permanent. New deposits close for ever, and existing depositors can still withdraw.</p>}
      <TxStatus state={state} />
    </section>
  );
}
