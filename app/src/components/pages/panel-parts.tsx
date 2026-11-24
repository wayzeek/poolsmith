"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useConnect, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { vaultAbi, zapperAbi } from "@poolsmith/abi";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct } from "@/lib/format";
import { useDeployment } from "@/lib/hooks";
import { ORACLE_DEVIATION } from "@/lib/pushed";
import { TokenIcon } from "../ui";

/** The zapper's ABI plus the vault's custom errors, so a revert inside the vault still reads by name when the zapper is called. */
export const zapperCallAbi = [...zapperAbi, ...vaultAbi.filter((x) => x.type === "error")] as const;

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

/**
 * Why deposits are paused: the pool's price is further from Chainlink's than a lagging feed explains, so it was likely
 * pushed, and a deposit now would be priced wrong. Withdrawals stay open: they take a share of each position as it
 * stands, and a pool's holdings at any price are worth no less at the real price than its holdings at the real price
 * (those minimise value at that price), so leaving early costs nothing.
 */
export function PushedNote({ gap }: { gap: number | null | undefined }) {
  if (gap === null || gap === undefined) return null;
  return (
    <p className="msg" role="alert" style={{ marginBottom: "var(--s2)" }}>
      Deposits are paused. Poolsmith&apos;s pool prices ETH {fmtPct(Math.abs(gap) * 100)}% {gap > 0 ? "above" : "below"} the market price from Chainlink, so a deposit now would cost you. They reopen once a trade brings the two back within {fmtPct(ORACLE_DEVIATION * 100)}%.
    </p>
  );
}

export type PayToken = "ETH" | "USDC";

/**
 * One line to pay with: the amount, the wallet's balance with Max, and a dropdown that picks ETH or USDC.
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
        <TokenPicker token={token} onToken={onToken} disabled={locked} />
      </div>
    </div>
  );
}

const TOKENS: { token: PayToken; name: string }[] = [
  { token: "ETH", name: "Ether" },
  { token: "USDC", name: "USD Coin" },
];

/**
 * The token dropdown: a button that opens a short list drawn in the page's own style (the browser's native menu looked
 * foreign). Keyboard: Enter, Space or the arrows open it, the arrows move, Enter or Space picks, Escape and Tab close.
 */
function TokenPicker({ token, onToken, disabled }: { token: PayToken; onToken: (t: PayToken) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const current = Math.max(0, TOKENS.findIndex((t) => t.token === token));

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const show = () => {
    setActive(current);
    setOpen(true);
  };
  const pick = (i: number) => {
    onToken(TOKENS[i].token);
    setOpen(false);
    button.current?.focus();
  };
  const onListKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a + (e.key === "ArrowDown" ? 1 : TOKENS.length - 1)) % TOKENS.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(active);
    } else if (e.key === " ") {
      // Picked on keyup instead, so the released Space never lands on the button as a click that reopens the list.
      e.preventDefault();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
      button.current?.focus();
    }
  };

  return (
    <span className="tokpick" ref={box}>
      <button
        ref={button}
        type="button"
        className="tokbtn"
        aria-label={`Pay with ${token}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
      >
        <TokenIcon token={token} />
        {token}
        <svg className="caret" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open ? (
        <ul ref={list} id={listId} className="toklist" role="listbox" aria-label="Pay with" tabIndex={-1} aria-activedescendant={`${listId}-${active}`} onKeyDown={onListKey} onKeyUp={(e) => e.key === " " && pick(active)}>
          {TOKENS.map((t, i) => (
            <li
              key={t.token}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={t.token === token}
              className={i === active ? "on" : undefined}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              <TokenIcon token={t.token} />
              <span>{t.token}</span>
              <span className="nm">{t.name}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </span>
  );
}
