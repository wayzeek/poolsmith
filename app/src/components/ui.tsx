"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { splitNumbers } from "@/lib/mono";
import { explorerOf } from "@/lib/chains";
import { shortAddress } from "@/lib/format";
import { tokenSet } from "@/lib/token";
import { useMarket, useRegistry, useWorld } from "@/lib/hooks";
import type { StrategyView } from "@/lib/stats";
import type { StrategyRecord } from "@/lib/world";
import { NO_DEPOSIT, NO_PRICE } from "@/lib/live-words";
import { Portrait, StageCanvas } from "./art";
import { BadgeEmblems } from "./Badges";
import { strategyBadges } from "@/lib/badges";
import { sgn } from "@/lib/copy";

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

/**
 * A signed result: the sign always shows, and the text is green for up and red for down, with zero in ink. Colour only
 * repeats what the sign says, so it is never the only signal.
 */
export function Signed({ value, digits = 1, unit = "%" }: { value: number | null; digits?: number; unit?: string }) {
  if (value === null) return <span className="muted">n/a</span>;
  const text = sgn(value, digits);
  return <span className={`n ${text.startsWith("−") ? "down" : text.startsWith("+") ? "up" : ""}`}>{`${text}${unit}`}</span>;
}

/** Text with any signed percentages in it coloured, for messages that quote a result. */
export function WithSigns({ text }: { text: string }) {
  return (
    <>
      {text.split(/([+−]\d+(?:\.\d+)?%)/u).map((part, i) =>
        /^[+−]\d/u.test(part) ? (
          <span key={i} className={part.startsWith("−") ? "down" : "up"}>
            {part}
          </span>
        ) : (
          part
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

export function Stat({ label, children, big }: { label: ReactNode; children: ReactNode; big?: boolean }) {
  return (
    <div className={`stat${big ? " big" : ""}`}>
      <div className="lbl">{label}</div>
      <div className="val">{children}</div>
    </div>
  );
}

/** A heading with a line under it and a way forward: used for loading, error, empty and not-found states. */
export function StateBlock({ title, children, action, role = "status", art }: { title: string; children?: ReactNode; action?: ReactNode; role?: "status" | "alert"; /** true draws the empty rack; a node draws that instead. */ art?: boolean | ReactNode }) {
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
          {art === true ? <StageCanvas kind="rack" /> : <div className="state-art">{art}</div>}
        </div>
      ) : (
        body
      )}
    </div>
  );
}

/** A page that doesn't exist, with a way back and an optional second way forward. */
export function Missing({ title, children, back, also, art = true }: { title: string; children?: ReactNode; back: { href: string; label: string }; also?: { href: string; label: string }; art?: boolean | ReactNode }) {
  return (
    <main id="main">
      <div className="wrap">
        <StateBlock
          title={title}
          art={art}
          action={
            <div className="state-actions">
              <Link className="btn quiet" href={back.href}>{back.label}</Link>
              {also ? <Link className="btn quiet" href={also.href}>{also.label}</Link> : null}
            </div>
          }
        >
          {children}
        </StateBlock>
      </div>
    </main>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <h3>Loading {what}…</h3>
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
      <p className="muted">Your funds are safe. Try again in a moment.</p>
      {onRetry ? (
        <button className="btn quiet" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/*
 * Token marks on a 16 by 16 pixel grid (drawn and checked in mocks/tokens). ETH is the octahedron with no coin: left
 * facets in ink, right in grey. USDC is the real USDC look, a blue coin with a white "( $ )". That blue (#2775ca,
 * USDC's brand blue) is an intentional exception to the one-blue rule, so the token is recognisable at a glance.
 */
const TOKEN_COLOURS: Record<string, string> = { "#": "#0b0c10", g: "#8b8d97", b: "#2775ca", w: "#ffffff" };
const ETH_GRID = [
  ".......#g.......",
  "......##gg......",
  ".....###ggg.....",
  ".....###ggg.....",
  "....####gggg....",
  "....####gggg....",
  "...#####ggggg...",
  "...#####ggggg...",
  "..######gggggg..",
  "....####gggg....",
  "......##gg......",
  "..#..........g..",
  "...##......gg...",
  ".....##..gg.....",
  "......##gg......",
  ".......#g.......",
];
const USDC_COIN = [
  ".....bbbbbb.....",
  "...bbbbbbbbbb...",
  "..bbbbbbbbbbbb..",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  "bbbbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbbbb",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  "..bbbbbbbbbbbb..",
  "...bbbbbbbbbb...",
  ".....bbbbbb.....",
];
const USDC_MARK = [
  "................",
  "................",
  "................",
  "...w...ww...w...",
  "..w..wwwwww..w..",
  "..w.ww.ww.....w.",
  "..w.ww.ww.....w.",
  "..w..wwwwww...w.",
  "..w....ww.ww..w.",
  "..w....ww.ww..w.",
  "..w..wwwwww...w.",
  "...w...ww...w...",
  "................",
  "................",
  "................",
  "................",
];
const ETH_S = [
  "....#g....",
  "....#g....",
  "...##gg...",
  "...##gg...",
  "..###ggg..",
  "...##gg...",
  "..#....g..",
  "...##gg...",
  "....#g....",
  "..........",
];
const USDC_SC = [
  "..bbbbbb..",
  ".bbbbbbbb.",
  "bbbbbbbbbb",
  "bbbbbbbbbb",
  "bbbbbbbbbb",
  "bbbbbbbbbb",
  "bbbbbbbbbb",
  "bbbbbbbbbb",
  ".bbbbbbbb.",
  "..bbbbbb..",
];
const USDC_SW = [
  "..........",
  "....ww....",
  "...wwww...",
  "...ww.....",
  "...wwww...",
  ".....ww...",
  "...wwww...",
  "....ww....",
  "..........",
  "..........",
];

/**
 * A token mark. It picks the pixel set by size so a caller cannot render either one at a fractional scale: at 24px and
 * below it uses the 10 by 10 set at exactly 20px (2x); above that it uses the 16 by 16 set at a whole multiple (32 or 48).
 */
export function TokenIcon({ token, size = 20 }: { token: "ETH" | "USDC"; size?: number }) {
  const { grid, px } = tokenSet(size);
  const small = grid === 10;
  const layers = small ? (token === "ETH" ? [ETH_S] : [USDC_SC, USDC_SW]) : token === "ETH" ? [ETH_GRID] : [USDC_COIN, USDC_MARK];
  return (
    <svg className="tok" width={px} height={px} viewBox={`0 0 ${grid} ${grid}`} shapeRendering="crispEdges" aria-hidden="true">
      {layers.flatMap((g, l) =>
        g.flatMap((row, y) => [...row].map((c, x) => (TOKEN_COLOURS[c] ? <rect key={`${l}-${x}-${y}`} x={x} y={y} width="1" height="1" fill={TOKEN_COLOURS[c]} /> : null))),
      )}
    </svg>
  );
}
export const ETH_ICON = <TokenIcon token="ETH" />;
export const USDC_ICON = <TokenIcon token="USDC" />;

/*
 * Network marks. Unichain is its official icon from the Unichain brand kit (unichain.org/brand-kit), drawn as-is in its
 * brand colour #f50db4, so the network is recognisable. The local anvil and the wrong-network warning are 8 by 8 pixel
 * marks in ink.
 */
const UNICHAIN_ICON =
  "M244.729 119.679C178.601 119.679 125.051 66.0743 125.051 0H120.408V119.679H0.729492V124.321C66.8578 124.321 120.408 177.926 120.408 244H125.051V124.321H244.729V119.679Z";
const MARK_COLOURS: Record<string, string> = { "#": "#0b0c10", g: "#8b8d97" };
const MARKS: Record<string, string[]> = {
  local: ["..####..", ".######.", "########", "###gg###", "###gg###", "########", ".######.", "..####.."],
  warning: ["...##...", "..####..", "..##g#..", ".###g##.", ".###g##.", "########", "###gg###", "########"],
};
export function ChainMark({ chainId, warning = false, size = 16 }: { chainId?: number; warning?: boolean; size?: number }) {
  if (!warning && chainId === 1301)
    return (
      <svg className="tok" width={size} height={size} viewBox="0.729 0 244 244" aria-hidden="true">
        <path d={UNICHAIN_ICON} fill="#f50db4" />
      </svg>
    );
  const grid = warning ? MARKS.warning : MARKS.local;
  return (
    <svg className="tok" width={size} height={size} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true">
      {grid.flatMap((row, y) => [...row].map((c, x) => (MARK_COLOURS[c] ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={MARK_COLOURS[c]} /> : null)))}
    </svg>
  );
}

/** An address as a link to the explorer when the chain has one, otherwise plain mono text. */
export function AddressLink({ address, chainId, full = false, name }: { address: string; chainId: number; full?: boolean; /** Shown instead of the address, e.g. "Price aligner". */ name?: string | null }) {
  const base = explorerOf(chainId);
  const text = name ?? (full ? address : shortAddress(address));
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
    <Link className="link nn" href={`/smiths/${address}`}>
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
 * A strategy's name wherever it appears. Names are free text anyone can choose, so the name comes with its id when
 * another strategy shows the same name, and, when `copyLine` is set, a plain line saying it copies another strategy's
 * rules. Otherwise lists leave the id out, so it is never read as a rank; `id` shows it anyway, as the strategy's own
 * page does. `link` makes the name a link to the strategy.
 */
export function StrategyName({ view, link, copyLine, badges, id }: { view: StrategyView; link?: boolean; copyLine?: boolean; badges?: boolean; id?: boolean }) {
  const reg = useRegistry();
  const now = useWorld().data?.now;
  const original = reg.original(view);
  const name = <bdi>{reg.name(view)}</bdi>;
  return (
    <>
      {link ? (
        <Link className="nm" href={`/strategies/${view.id}`}>
          {name}
        </Link>
      ) : (
        name
      )}
      {id || reg.ambiguous(view) ? <span className="sid">#{view.id}</span> : null}
      {badges && now !== undefined ? <BadgeEmblems ids={strategyBadges(view, now)} /> : null}
      {copyLine && original ? <span className="sub">Copy of <bdi>{original.name}</bdi>{reg.ambiguous(view) || original.name === reg.name(view) ? ` #${original.id}` : ""}</span> : null}
    </>
  );
}

/** A table row's "vs just holding": the live record against holding in percent. Without a record it says why in words. */
export function VsHolding({ record, pct }: { record: StrategyRecord | undefined; pct: number | null }) {
  const price = useMarket().data?.price;
  if (!record?.ledger || pct === null) return <span className="muted">{record?.launch ? NO_PRICE : NO_DEPOSIT}</span>;
  // ETH's own move over the same span, so a result behind holding reads against what the market did.
  const launch = record.launch?.price;
  const eth = price && launch ? (price / launch - 1) * 100 : null;
  return (
    <>
      <Signed value={pct} />
      {eth !== null ? <span className="ethmove">ETH {sgn(eth, 1)}%</span> : null}
    </>
  );
}
