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
import { Tip } from "../Tip";
import { AUTO_SLIPPAGE, useSlippage } from "@/lib/slippage-setting";

/** The zapper's ABI plus the vault's custom errors, so a revert inside the vault still reads by name when the zapper is called. */
export const zapperCallAbi = [...zapperAbi, ...vaultAbi.filter((x) => x.type === "error")] as const;

const SLIP_MEANING = `The most the price can move against you before the transaction is cancelled. Auto uses ${AUTO_SLIPPAGE}%, enough for normal moves at these sizes.`;

/**
 * Max slippage, as on Uniswap: Auto or a percentage typed freely, shared by deposit, withdraw and forge and remembered
 * in this browser. Collapsed it is one line; the gear opens the controls in place, pushing the panel down, never over it.
 */
export function SlippageSettings() {
  const sl = useSlippage();
  const [open, setOpen] = useState(false);
  // The collapsed and open rows are different buttons, so focus is handed across on each toggle (never on first render).
  const toggled = useRef(false);
  const valRef = useRef<HTMLButtonElement>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // An outside click collapses the control without moving focus: the click already put it where the person meant it.
  const keepFocus = useRef(false);
  const toggle = (next: boolean) => {
    toggled.current = true;
    keepFocus.current = false;
    setOpen(next);
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      toggled.current = true;
      keepFocus.current = true;
      setOpen(false);
    };
    // Escape only counts from inside the control, and not when something inside (the label's tip) already used it.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !rootRef.current?.contains(document.activeElement)) return;
      toggle(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => {
    if (!toggled.current) return;
    if (open) {
      if (sl.auto) gearRef.current?.focus();
    } else if (!keepFocus.current) valRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // One short line under the controls, only while they are open and only when it matters.
  const hint =
    sl.warning === "high"
      ? "High slippage: you may get a much worse price."
      : sl.warning === "low"
        ? "Very low: the transaction may fail, so 0.1% is used."
        : sl.warning === "invalid"
          ? "Use 0.1% to 50%."
          : null;
  const high = sl.warning === "high";
  const gearIcon = (
    <svg width="16" height="16" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="currentColor" d="M6 0h4v1h-4zM6 1h4v1h-4zM2 2h2v1h-2zM6 2h4v1h-4zM12 2h2v1h-2zM2 3h12v1h-12zM3 4h10v1h-10zM3 5h3v1h-3zM10 5h3v1h-3zM0 6h5v1h-5zM11 6h5v1h-5zM0 7h5v1h-5zM11 7h5v1h-5zM0 8h5v1h-5zM11 8h5v1h-5zM0 9h5v1h-5zM11 9h5v1h-5zM3 10h3v1h-3zM10 10h3v1h-3zM3 11h10v1h-10zM2 12h12v1h-12zM2 13h2v1h-2zM6 13h4v1h-4zM12 13h2v1h-2zM6 14h4v1h-4zM6 15h4v1h-4z" />
    </svg>
  );
  return (
    <div ref={rootRef} className={`slip${open ? " open" : ""}`}>
      <div className="slipline">
        <Tip focusable className="sliplabel" text={SLIP_MEANING}>
          <span>Max slippage</span>
        </Tip>
        {open ? (
          <span className="slipctl">
            <button className={sl.auto ? "on" : undefined} aria-pressed={sl.auto} onClick={sl.setAuto}>{sl.auto ? `Auto (${AUTO_SLIPPAGE}%)` : "Auto"}</button>
            <span className={`slipin${sl.warning === "invalid" ? " bad" : ""}`}>
              <input inputMode="decimal" autoComplete="off" placeholder={AUTO_SLIPPAGE} aria-label="Custom max slippage in percent" value={sl.custom} onChange={(e) => sl.setCustom(e.target.value.replace(/[^0-9.]/g, ""))} autoFocus={!sl.auto} />%
            </span>
            <button ref={gearRef} className="slipgear" aria-label="Close slippage settings" aria-expanded onClick={() => toggle(false)}>{gearIcon}</button>
          </span>
        ) : (
          <button className="slipval" aria-label={`Max slippage ${sl.text}%${sl.auto ? ", Auto" : high ? ", high" : ""}. Change`} aria-expanded={false} onClick={() => toggle(true)} ref={valRef}>
            <span className={`nn${high ? " down" : ""}`}>{`${sl.text}%`}</span>
            {sl.auto ? <span className="muted">· Auto</span> : high ? <span className="down">high</span> : null}
            {gearIcon}
          </button>
        )}
      </div>
      {open && hint ? <p className={`sliphint${high || sl.warning === "low" ? " down" : ""}`} role="status">{hint}</p> : null}
    </div>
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
 * The amount box, laid out as on Uniswap because people already know it: the label and the quick amounts on top (shown
 * on hover or focus, with their space kept so nothing moves), the amount and the token below, and under it the amount's
 * dollar value and the balance. With no token picker (`unit` instead), it takes a share in percent.
 */
export function TokenBox({
  id,
  label,
  token,
  onToken,
  unit,
  value,
  onChange,
  bad,
  describedBy,
  usd: usdText,
  balance,
  onPct,
  locked,
}: {
  id: string;
  label: string;
  token?: PayToken;
  onToken?: (t: PayToken) => void;
  /** Shown in place of the token picker, such as "%". */
  unit?: string;
  value: string;
  onChange: (v: string) => void;
  bad?: boolean;
  describedBy?: string;
  /** The typed amount in dollars, or null when there is none to show. */
  usd: string | null;
  /** The balance with its unit, or null when no wallet is connected. */
  balance: string | null;
  /** Sets a share of the balance; 100 is Max. Absent when there is nothing to take a share of. */
  onPct?: (pct: number) => void;
  /** Fixed once the amount is spent on a first step. */
  locked?: boolean;
}) {
  return (
    <div className={`tbox${bad ? " bad" : ""}${locked ? " locked" : ""}`}>
      <label className="tblabel" htmlFor={id}>{label}</label>
      <div className="tbmid">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-describedby={describedBy}
          value={value}
          readOnly={locked}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
        />
        {unit ? <span className="tbunit">{unit}</span> : token && onToken ? <TokenPicker token={token} onToken={onToken} disabled={locked} /> : null}
      </div>
      {/* After the input in the page order, so Tab reaches them next; drawn at the top right like Uniswap's. */}
      {onPct && !locked ? (
        <span className="tbquick" role="group" aria-label="Quick amounts">
          {[25, 50, 75, 100].map((p) => (
            <button key={p} type="button" onClick={() => onPct(p)}>{p === 100 ? "Max" : `${p}%`}</button>
          ))}
        </span>
      ) : null}
      <div className="tbbot">
        <span>{usdText ?? "\u00a0"}</span>
        <span className="nn">{balance ?? ""}</span>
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
