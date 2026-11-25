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
import { fmtDay, shortAddress, shortHash } from "@/lib/format";
import { useDeployment, useMarket } from "@/lib/hooks";
import { FRESH_AGE } from "@/lib/oracle";
import { useTx } from "@/lib/tx-provider";
import replaySpan from "@/generated/replay-span.json";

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
            {/* On a phone the right-hand links move into this menu. */}
            <Link className="only-m" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
              Forge a strategy
            </Link>
            {isConnected && address ? (
              <Link className="only-m" href="/positions" aria-current={pathname.startsWith("/positions") ? "page" : undefined}>
                My positions
              </Link>
            ) : null}
          </nav>
        </div>
        <div className="right">
          {/* One filled element: Forge a strategy when connected, Connect wallet when not. Everything else is plain text. */}
          {isConnected && address ? (
            <Link className="btn ink sm hide-m" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
              Forge a strategy
            </Link>
          ) : (
            <Link className="navitem forge hide-m" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
              Forge a strategy
            </Link>
          )}
          <span className="gap24"><NetworkPicker /></span>
          {isConnected && address ? (
            <>
              <Link className="navitem gap20 hide-m" href="/positions" aria-current={pathname.startsWith("/positions") ? "page" : undefined}>
                My positions
              </Link>
              <Link className="navitem gap20 wallet" href={`/smith/${address}`} aria-label={`Your page, ${shortAddress(address)}`}>
                <Portrait address={address} />
                <span className="nn hide-m">{shortAddress(address)}</span>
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

/** First and last block timestamps of the mainnet swap files the testnet trader replays, written by prepare-data. */
const REPLAYED = replaySpan as { start: number | null; end: number | null };
/** Unichain Sepolia, the only chain where the trader replays mainnet swaps into the pool. */
const REPLAYED_CHAIN = 1301;

/**
 * The site footer: what Poolsmith is, the main links, and the live contracts with explorer links, so anyone can check
 * the code that holds the money. On the testnet it also says where the pool's trades come from, since they are
 * replayed rather than organic. Backtest caveats live with the backtest results.
 */
export function Footer() {
  const { deployment, chainId } = useDeployment();
  const { start, end } = REPLAYED;
  const replayed =
    chainId === REPLAYED_CHAIN && start !== null && end !== null
      ? `Trades in this testnet pool are replayed from real Uniswap mainnet weeks (${fmtDay(start)} to ${fmtDay(end)}), repeating every ${Math.round((end - start) / 86_400)} days.`
      : null;
  const explorer = explorerOf(chainId);
  const chain = chainById(chainId)?.name;
  const contract = (label: string, a: string) => (
    <li key={label}>
      {explorer ? (
        <a className="footlink" href={`${explorer}/address/${a}`} target="_blank" rel="noopener">
          {label} <span className="nn">{shortAddress(a)}</span> ↗
        </a>
      ) : (
        <span>
          {label} <span className="nn">{shortAddress(a)}</span>
        </span>
      )}
    </li>
  );
  return (
    <footer>
      <div className="wrap footgrid">
        <div className="footbrand">
          <Link className="brand" href="/">
            <Logo />
            <span className="wordmark">Poolsmith</span>
          </Link>
          <p>Immutable Uniswap v4 LP strategies. Creators are paid only when you beat holding.</p>
          {replayed ? <p className="note">{replayed}</p> : null}
        </div>
        <nav aria-label="Footer">
          <h2 className="foothead">Pages</h2>
          <ul>
            <li><Link className="footlink" href="/">Strategies</Link></li>
            <li><Link className="footlink" href="/leaderboard">Leaderboard</Link></li>
            <li><Link className="footlink" href="/how">How it works</Link></li>
            <li><Link className="footlink" href="/create">Forge a strategy</Link></li>
          </ul>
        </nav>
        {deployment ? (
          <div>
            <h2 className="foothead">Contracts{chain ? ` on ${chain}` : ""}</h2>
            <ul>
              {contract("Vault", deployment.vault)}
              {contract("Hook", deployment.hook)}
              {contract("Zapper", deployment.zapper)}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="wrap">
        <div className="footbase">
          <span>© 2026 Poolsmith</span>
          <span>Built on Uniswap v4 for the Uniswap Hook Incubator</span>
        </div>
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
