"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { splitNumbers } from "@/lib/mono";
import { explorerOf } from "@/lib/chains";
import { shortAddress } from "@/lib/format";
import { useRegistry } from "@/lib/hooks";
import type { StrategyView } from "@/lib/stats";
import { Portrait, StageCanvas } from "./art";

/** Text with its numbers set in Plex Mono, the rest in Plex Sans. */
export function M({ children }: { children: string | number }) {
  return (
    <>
      {splitNumbers(String(children)).map((p, i) =>
        p.num ? (
          <span key={i} className="n">
            {p.text}
          </span>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/** Label and value on the shared 200px label column, with an optional one-line note under the value. */
export function Row({ k, children, note }: { k: ReactNode; children?: ReactNode; note?: ReactNode }) {
  return (
    <div className="row">
      <div className="k">{k}</div>
      <div className="v">
        {children}
        {note ? <span className="vn">{note}</span> : null}
      </div>
    </div>
  );
}

export function Fold({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="why">
      <summary>{summary}</summary>
      <p>{children}</p>
    </details>
  );
}

export function Stat({ label, children, big }: { label: string; children: ReactNode; big?: boolean }) {
  return (
    <div className={`stat${big ? " big" : ""}`}>
      <div className="lbl">{label}</div>
      <div className="val">{children}</div>
    </div>
  );
}

/** A heading with a line under it and a way forward: used for loading, error, empty and not-found states. */
export function StateBlock({ title, children, action, role = "status", art }: { title: string; children?: ReactNode; action?: ReactNode; role?: "status" | "alert"; art?: boolean }) {
  const body = (
    <div>
      <h3>{title}</h3>
      {children ? <p className="muted" style={{ maxWidth: 520 }}>{children}</p> : null}
      {action}
    </div>
  );
  return (
    <div className="state" role={role}>
      {art ? (
        <div className="build" style={{ alignItems: "center" }}>
          {body}
          <StageCanvas kind="rack" />
        </div>
      ) : (
        body
      )}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <h3>Loading {what}…</h3>
      <p className="muted">Reading from the network. This usually takes a few seconds.</p>
      <div className="skel" style={{ width: "92%" }} />
      <div className="skel" style={{ width: "78%" }} />
      <div className="skel" style={{ width: "85%" }} />
    </div>
  );
}

export function LoadError({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="state" role="alert">
      <h3>Can&apos;t reach the network</h3>
      <p className="muted" style={{ maxWidth: 520 }}>
        Nothing can be shown right now. Your funds are not affected, and withdrawals work as soon as the connection is back.
      </p>
      {onRetry ? (
        <button className="btn quiet" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/* Token marks drawn as 10x10 pixel art, in the same hand as the anvil and the smith. */
const COIN = [
  "...####...",
  ".########.",
  ".########.",
  "##########",
  "##########",
  "##########",
  "##########",
  ".########.",
  ".########.",
  "...####...",
];
const ETH_GLYPH = [
  "..........",
  "....##....",
  "....##....",
  "...####...",
  "..######..",
  "...####...",
  "..#.##.#..",
  "...####...",
  "....##....",
  "..........",
];
const USDC_GLYPH = [
  "..........",
  "..........",
  ".....#....",
  "...####...",
  "...#.#....",
  "...####...",
  ".....##...",
  "...####...",
  ".....#....",
  "..........",
];
function pixels(grid: string[], fill: string) {
  return grid.flatMap((row, y) =>
    [...row].map((c, x) => (c === "#" ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fill} /> : null)),
  );
}
function pixelToken(coin: string, glyph: string[], glyphFill: string) {
  return (
    <svg className="tok" width="20" height="20" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden="true">
      {pixels(COIN, coin)}
      {pixels(glyph, glyphFill)}
    </svg>
  );
}
export const ETH_ICON = pixelToken("var(--ink)", ETH_GLYPH, "var(--paper)");
export const USDC_ICON = pixelToken("#b9bac2", USDC_GLYPH, "var(--ink)");

/** An address as a link to the explorer when the chain has one, otherwise plain mono text. */
export function AddressLink({ address, chainId, full = false }: { address: string; chainId: number; full?: boolean }) {
  const base = explorerOf(chainId);
  const text = full ? address : shortAddress(address);
  return base ? (
    <a className="link nn" href={`${base}/address/${address}`} target="_blank" rel="noopener">
      {text} ↗
    </a>
  ) : (
    <span className="nn">{text}</span>
  );
}

export function SmithLink({ address }: { address: string }) {
  return (
    <Link className="link nn" href={`/smith/${address}`}>
      {shortAddress(address)}
    </Link>
  );
}

/** A creator in a table row: their generated smith beside the short address, linking to their page. */
export function CreatorCell({ address }: { address: string }) {
  return (
    <div className="creatorcell">
      <Portrait address={address} />
      <SmithLink address={address} />
    </div>
  );
}

/**
 * A strategy's name wherever it appears. Names are free text anyone can choose, so the name always comes with what makes
 * it trustworthy: its id when another strategy looks the same, and, when `copyLine` is set, a plain line saying it copies
 * another strategy's rules. `href` makes the name a link to the strategy.
 */
export function StrategyName({ view, link, copyLine }: { view: StrategyView; link?: boolean; copyLine?: boolean }) {
  const reg = useRegistry();
  const original = reg.original(view);
  return (
    <>
      {link ? (
        <Link className="nm" href={`/strategy/${view.id}`}>
          <bdi>{reg.label(view)}</bdi>
        </Link>
      ) : (
        <bdi>{reg.label(view)}</bdi>
      )}
      {copyLine && original ? <span className="sub">Copy of {original.label}</span> : null}
    </>
  );
}

export const Crumb = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link className="crumb" href={href}>
    {children}
  </Link>
);
