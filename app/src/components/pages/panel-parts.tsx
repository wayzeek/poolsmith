"use client";

import { useState } from "react";
import { useConnect, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct, fmtSignedPct } from "@/lib/format";
import { useDeployment } from "@/lib/hooks";
import { ORACLE_DEVIATION } from "@/lib/pushed";
import { TokenIcon } from "../ui";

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

export type PayToken = "ETH" | "USDC";

/**
 * One line to pay with: the amount, the wallet's balance with Max, and a dropdown that picks ETH or USDC. The dropdown is
 * a native select, so it works with the keyboard and on a phone; the icon is drawn over its left edge.
 */
export function TokenField({
  id,
  token,
  onToken,
  value,
  onChange,
  bad,
  describedBy,
  balance,
  onMax,
  maxDisabled,
  locked,
}: {
  id: string;
  token: PayToken;
  onToken: (t: PayToken) => void;
  value: string;
  onChange: (v: string) => void;
  bad?: boolean;
  describedBy?: string;
  /** Formatted balance, or null when no wallet is connected. */
  balance: string | null;
  onMax: () => void;
  maxDisabled?: boolean;
  /** Fixed once the amount is spent on a first step. */
  locked?: boolean;
}) {
  return (
    <div className={`tokin one${bad ? " bad" : ""}`}>
      <div className="tr">
        <input id={id} inputMode="decimal" autoComplete="off" aria-label={`${token} to pay`} aria-describedby={describedBy} value={value} readOnly={locked} onChange={(e) => onChange(e.target.value)} />
        {balance !== null ? (
          <span className="note bal">
            Balance <span className="nn">{balance}</span>{" "}
            <button className="link note" disabled={maxDisabled} onClick={onMax}>
              Max
            </button>
          </span>
        ) : null}
        <span className="tokpick">
          <TokenIcon token={token} />
          <select aria-label="Pay with" disabled={locked} value={token} onChange={(e) => onToken(e.target.value as PayToken)}>
            <option value="ETH">ETH</option>
            <option value="USDC">USDC</option>
          </select>
          <svg className="caret" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </span>
      </div>
    </div>
  );
}
