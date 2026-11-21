"use client";

import { useState } from "react";
import { useConnect, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct, fmtSignedPct } from "@/lib/format";
import { useDeployment } from "@/lib/hooks";
import { ORACLE_DEVIATION } from "@/lib/pushed";

export function PriceProtection({ slip, setSlip }: { slip: string; setSlip: (v: string) => void }) {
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

export function usePrimary() {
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

export function PushedNote({ gap }: { gap: number | null | undefined }) {
  if (gap === null || gap === undefined) return null;
  return (
    <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>
      Paused: the pool price is {fmtSignedPct(gap * 100)} off the oracle (over {fmtPct(ORACLE_DEVIATION * 100)}). It should settle in a few blocks.
    </p>
  );
}
