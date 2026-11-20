"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { erc20Abi, formatEther, formatUnits } from "viem";
import { useAccount, useBalance, useConnect, useDisconnect, useReadContract, useSwitchChain } from "wagmi";
import { MiniSmith, Portrait } from "./art";
import { ETH_ICON, USDC_ICON } from "./ui";
import { chainById, defaultChainId, explorerOf } from "@/lib/chains";
import { shortAddress, shortHash } from "@/lib/format";
import { num } from "@/lib/copy";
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
  { href: "/money", label: "Your money", match: (p: string) => p.startsWith("/money") },
  { href: "/rankings", label: "Rankings", match: (p: string) => p.startsWith("/rankings") || p.startsWith("/smith") },
  { href: "/how", label: "How it works", match: (p: string) => p.startsWith("/how") },
];

function WalletMenu({ onClose }: { onClose: () => void }) {
  const { address, chainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { deployment, chainId: appChain } = useDeployment();
  const [copied, setCopied] = useState(false);
  const eth = useBalance({ address, chainId: appChain });
  const usdc = useReadContract({ address: deployment?.usdc, abi: erc20Abi, functionName: "balanceOf", args: address ? [address] : undefined, chainId: appChain, query: { enabled: !!address && !!deployment } });
  const explorer = explorerOf(appChain);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
  }, []);
  if (!address) return null;
  return (
    <div className="wmenu" id="wmenu" ref={ref}>
      <p className="note">Connected on {chainById(chainId ?? appChain)?.name ?? "an unsupported network"}</p>
      <div className="creatorcell" style={{ margin: "var(--s1) 0" }}>
        <Portrait address={address} />
        <p className="nn" style={{ fontSize: 12, lineHeight: "18px", wordBreak: "break-all" }}>{address}</p>
      </div>
      <div className="bal">
        <span className="tokpair">{ETH_ICON}ETH</span>
        <span className="nn">{eth.data ? Number(formatEther(eth.data.value)).toFixed(4) : "…"}</span>
      </div>
      <div className="bal">
        <span className="tokpair">{USDC_ICON}USDC</span>
        <span className="nn">{usdc.data !== undefined ? num(Number(formatUnits(usdc.data, 6)), 2) : "…"}</span>
      </div>
      <div className="acts">
        <button
          onClick={() => {
            void navigator.clipboard?.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </button>
        {explorer ? (
          <a href={`${explorer}/address/${address}`} target="_blank" rel="noopener">
            View on explorer ↗
          </a>
        ) : null}
        <button
          onClick={() => {
            disconnect();
            onClose();
          }}
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}

export function Header() {
  const pathname = usePathname();
  const { address, isConnected } = useAccount();
  const { chainId, wrongChain } = useDeployment();
  const { connect, connectors, error: connectError, reset } = useConnect();
  const { switchChain } = useSwitchChain();
  const [menu, setMenu] = useState(false);
  const [wmenu, setWmenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!wmenu) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setWmenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWmenu(false);
        document.getElementById("walletbtn")?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [wmenu]);

  const netName = chainById(chainId)?.name ?? "Unknown network";
  const net = wrongChain ? (
    <button className="btn primary sm" onClick={() => switchChain({ chainId: defaultChainId })}>
      Switch to {chainById(defaultChainId)?.name}
    </button>
  ) : (
    <span className="net">{netName}</span>
  );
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
          <Link className="btn quiet sm" href="/create" aria-current={pathname.startsWith("/create") ? "page" : undefined}>
            Create a strategy
          </Link>
          {net}
          {isConnected && address ? (
            <div className="walletwrap" ref={wrapRef}>
              <button className="btn quiet sm wallet nn" id="walletbtn" aria-expanded={wmenu} aria-haspopup="true" onClick={() => setWmenu((v) => !v)}>
                {shortAddress(address)}
              </button>
              {wmenu ? <WalletMenu onClose={() => setWmenu(false)} /> : null}
            </div>
          ) : (
            <>
              {connectError ? <span className="note">No wallet found in this browser.</span> : null}
              <button
                className="btn primary sm wallet"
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
          <p style={{ marginBottom: "var(--s1)" }}>
            Contracts: vault {link(deployment.vault)}, hook {link(deployment.hook)}. Immutable, tested, not audited.
          </p>
        ) : null}
        <p>
          {week ? `Replayed results come from mainnet prices and trades for ${week}, scaled to Poolsmith's size: a model, not live results. ` : ""}
          Everything else is read from the vault on {chainById(chainId)?.name ?? "this network"}, with ETH priced at the vault&apos;s own price source.
        </p>
        {week ? (
          <details className="why" style={{ marginTop: "var(--s1)" }}>
            <summary>Limits of the replay</summary>
            <p>
              Trading flow is mainnet&apos;s, scaled down, and arbitrage may be counted twice, which pushes results down. Values use the Chainlink price, which can lag the market by up to 0.5%. Gas for moves is estimated without the layer-1 data fee. Other people&apos;s tokens in the pool and real trading apps are not modelled.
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
          {toast.message}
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
