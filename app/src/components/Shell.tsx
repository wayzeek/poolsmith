"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useConnect, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { MiniSmith, Portrait } from "./art";
import { ChainMark, WithSigns } from "./ui";
import { chainById, defaultChainId, deployedChains, explorerOf } from "@/lib/chains";
import { setPreferredChain } from "@/lib/preferred-chain";
import { shortAddress, shortHash } from "@/lib/format";
import { useDeployment, useMarket, useReplay } from "@/lib/hooks";
import { FRESH_AGE } from "@/lib/oracle";
import { useTx } from "@/lib/tx-provider";

const ANVIL = [
  "......################",
  ".#####################",
  "...###################",
  "......################",
  ".........##########...",
  "..........########....",
  "..........########....",
  ".........##########...",
  ".......##############.",
  ".......##############.",
];

/** The pixel anvil: pointed horn left, flat face, overhanging heel, narrow waist, wide feet. */
const Logo = () => (
  <svg className="logo" height="24" viewBox="0 0 22 10" shapeRendering="crispEdges" role="img" aria-label="Poolsmith" fill="#0b0c10">
    <title>Poolsmith</title>
    {ANVIL.flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => <rect key={`${y}-${m.index}`} x={m.index} y={y} width={m[0].length} height={1} />))}
  </svg>
);

const NAV = [
  { href: "/", label: "Strategies", match: (p: string) => p === "/" || p.startsWith("/strategy") },
  { href: "/leaderboard", label: "Leaderboard", match: (p: string) => p.startsWith("/leaderboard") },
  { href: "/how", label: "How it works", match: (p: string) => p.startsWith("/how") },
];

const Chevron = () => (
  <svg width="8" height="5" viewBox="0 0 8 5" shapeRendering="crispEdges" aria-hidden="true" fill="var(--muted)">
    <rect x="0" y="0" width="2" height="1" /><rect x="6" y="0" width="2" height="1" /><rect x="1" y="1" width="2" height="1" /><rect x="5" y="1" width="2" height="1" /><rect x="2" y="2" width="4" height="1" /><rect x="3" y="3" width="2" height="1" />
  </svg>
);

/** A small chain picker: the current network's mark and a chevron. The menu lists the supported networks. */
function NetworkPicker() {
  const { isConnected } = useWallet();
  const { chainId, wrongChain } = useDeployment();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (setOpen(false), ref.current?.querySelector("button")?.focus());
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const choose = (id: number) => {
    setError(null);
    if (!isConnected) {
      setPreferredChain(id);
      setOpen(false);
      return;
    }
    // The menu stays open if the wallet declines or cannot switch, with a plain note.
    switchChain({ chainId: id }, { onSuccess: () => setOpen(false), onError: () => setError("Your wallet didn't switch.") });
  };
  // A disclosure, not an ARIA menu: a button that opens a short list of buttons, the current one marked with aria-current.
  const others = wrongChain ? deployedChains.filter((c) => c.id !== defaultChainId) : deployedChains;
  return (
    <div className="walletwrap" ref={ref} onBlur={(e) => { if (open && !ref.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <button className="navitem picker" aria-expanded={open} aria-label={wrongChain ? "Wrong network, switch" : `Network: ${chainById(chainId)?.name}`} onClick={() => setOpen((v) => !v)}>
        {wrongChain ? <span className="down">Wrong network</span> : <ChainMark chainId={chainId} />}
        <Chevron />
      </button>
      {open ? (
        <div className="wmenu netmenu">
          {wrongChain ? (
            <button className="netitem" onClick={() => choose(defaultChainId)}>
              <ChainMark chainId={defaultChainId} />
              <span>Switch to {chainById(defaultChainId)?.name}</span>
            </button>
          ) : null}
          {others.map((c) => (
            <button key={c.id} className="netitem" aria-current={c.id === chainId && !wrongChain ? "true" : undefined} onClick={() => choose(c.id)}>
              <ChainMark chainId={c.id} />
              <span>{c.name}</span>
              {c.id === chainId && !wrongChain ? <span className="check" aria-hidden="true">✓</span> : null}
            </button>
          ))}
          {error ? <p className="msg" role="status" style={{ padding: "4px 8px" }}>{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export function Header() {
  const pathname = usePathname();
  const { address, isConnected } = useWallet();
  const { connect, connectors, error: connectError, reset } = useConnect();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [pathname]);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 0);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header className={`nav${scrolled ? " scrolled" : ""}`}>
      <div className="wrap">
        <div className="left">
          <Link className="brand" href="/">
            <Logo />
            <span className="wordmark">Poolsmith</span>
          </Link>
          <nav aria-label="Main" className={menu ? "open" : ""}>
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={n.match(pathname) ? "page" : undefined}>
                {n.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="right">
          {/* One filled element: Forge a strategy when connected, Connect wallet when not. Everything else is plain text. */}
          {isConnected && address ? (
            <Link className="btn ink sm" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
              Forge a strategy
            </Link>
          ) : (
            <Link className="navitem forge" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
              Forge a strategy
            </Link>
          )}
          <span className="gap24"><NetworkPicker /></span>
          {isConnected && address ? (
            <>
              <Link className="navitem gap20" href="/positions" aria-current={pathname.startsWith("/positions") ? "page" : undefined}>
                My positions
              </Link>
              <Link className="navitem gap20 wallet" href={`/smith/${address}`} aria-label={`Your page, ${shortAddress(address)}`}>
                <Portrait address={address} />
                <span className="nn">{shortAddress(address)}</span>
              </Link>
            </>
          ) : (
            <>
              {connectError ? <span className="note gap20">No wallet found.</span> : null}
              <button
                className="btn primary sm gap20"
                onClick={() => {
                  reset();
                  connect({ connector: connectors[0] });
                }}
              >
                Connect wallet
              </button>
            </>
          )}
          <button className="btn quiet sm menubtn" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            {menu ? "Close" : "Menu"}
          </button>
        </div>
      </div>
    </header>
  );
}

/** Whether the ETH price source is out of date (or unreadable): deposits and creating are then paused. */
export function useStale(): boolean {
  const market = useMarket();
  if (!market.data) return false;
  return !market.data.hasOracle || market.data.staleness > FRESH_AGE;
}

export function StaleBanner() {
  const stale = useStale();
  if (!stale) return null;
  return (
    <div className="banner" role="status">
      <div className="wrap">
        <b>The ETH price source is out of date.</b> Strategies can&apos;t move back to the current price and new deposits are paused until it updates. Withdrawals still work.
      </div>
    </div>
  );
}

export function Footer() {
  const { deployment, chainId } = useDeployment();
  const replay = useReplay();
  const explorer = explorerOf(chainId);
  const link = (a: string) =>
    explorer ? (
      <a className="link nn" href={`${explorer}/address/${a}`} target="_blank" rel="noopener">
        {shortAddress(a)} ↗
      </a>
    ) : (
      <span className="nn">{shortAddress(a)}</span>
    );
  const week = replay.data ? replayWeekLabel(replay.data.data.times) : null;
  return (
    <footer>
      <div className="wrap">
        {deployment ? (
          <p>
            Vault {link(deployment.vault)} · Hook {link(deployment.hook)} · Immutable, tested, not audited.
          </p>
        ) : null}
        {week ? (
          <details className="why" style={{ marginTop: "var(--s1)" }}>
            <summary>About the replay</summary>
            <p>
              Replayed figures use mainnet prices and trades for {week}, scaled to Poolsmith&apos;s size. A model, not live results. Arbitrage may be counted twice, the Chainlink price can lag by up to 0.5%, and move gas leaves out the layer-1 fee.
            </p>
          </details>
        ) : null}
      </div>
    </footer>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "9 to 16 Nov 2026" from the replay's timestamps. */
export function replayWeekLabel(times: number[]): string {
  const a = new Date(times[0] * 1000);
  const b = new Date(times[times.length - 1] * 1000);
  const day = (d: Date) => d.getUTCDate();
  const mon = (d: Date) => MONTHS[d.getUTCMonth()];
  return a.getUTCMonth() === b.getUTCMonth() ? `${day(a)} to ${day(b)} ${mon(b)} ${b.getUTCFullYear()}` : `${day(a)} ${mon(a)} to ${day(b)} ${mon(b)} ${b.getUTCFullYear()}`;
}

export function Toast() {
  const { toast, dismiss, run } = useTx();
  if (!toast || toast.hidden) return null;
  const base = explorerOf(toast.chainId);
  const link = toast.hash ? (
    base ? (
      <>
        {" "}
        <a className="link" href={`${base}/tx/${toast.hash}`} target="_blank" rel="noopener">
          View on explorer ↗
        </a>
      </>
    ) : (
      <>
        {" "}
        <span className="nn">{shortHash(toast.hash)}</span>
      </>
    )
  ) : null;
  const head = toast.status === "pending" ? "Pending" : toast.status === "ok" ? "Confirmed" : toast.status === "fail" ? "Failed" : "Cancelled";
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast.status === "pending" ? <MiniSmith /> : null}
      <div>
        <b>{head}</b>
        <span className="muted">
          <WithSigns text={toast.message} />
          {link}
          {toast.status === "fail" && toast.plan ? (
            <>
              {" "}
              <button className="link" onClick={() => void run(toast.plan!)}>
                Try again
              </button>
            </>
          ) : null}
        </span>
      </div>
      <button className="x" onClick={dismiss} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}
