import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactElement, ReactNode } from "react";
import { EMPTY, PALETTE, type Buf } from "@/lib/art/buf";
import { hallmarkPixels } from "@/lib/art/hallmark";
import { pieceRulesFor, portraitBuf, type Headwear } from "@/lib/art/pieces";
import { stageFrame } from "@/lib/art/stage";
import type { CreatorRank } from "@/lib/stats";
import { usd } from "@/lib/copy";
import { fmtPct, shortAddress } from "@/lib/format";
import { daysText } from "@/lib/live-words";
import { ANVIL } from "@/lib/anvil";
import type { ShareData } from "./data";

export const SIZE = { width: 1200, height: 630 };
export const CONTENT_TYPE = "image/png";

const INK = "#0b0c10";
const PAPER = "#fafaf7";
const MUTED = "#555761";
const UP = "#1c7048";
const DOWN = "#b4322a";
const GEAR: Record<CreatorRank, Headwear> = { Apprentice: "bandana", Journeyman: "goggles", Master: "helmet" };

/* ---- pixel art as SVG: one rect per horizontal run, drawn at a whole-pixel scale so it stays crisp ---- */

function BufSvg({ buf, scale }: { buf: Buf; scale: number }) {
  const rects: ReactNode[] = [];
  for (let y = 0; y < buf.h; y++) {
    let x = 0;
    while (x < buf.w) {
      const c = buf.get(x, y);
      let e = x + 1;
      while (e < buf.w && buf.get(e, y) === c) e++;
      if (c !== EMPTY) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={e - x} height={1} fill={PALETTE[c]} />);
      x = e;
    }
  }
  return (
    <svg width={buf.w * scale} height={buf.h * scale} viewBox={`0 0 ${buf.w} ${buf.h}`} shapeRendering="crispEdges">
      {rects}
    </svg>
  );
}

function Grid({ rows, scale, fill = INK }: { rows: string[]; scale: number; fill?: string }) {
  const w = rows[0].length;
  return (
    <svg width={w * scale} height={rows.length * scale} viewBox={`0 0 ${w} ${rows.length}`} shapeRendering="crispEdges">
      {rows.flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => <rect key={`${y}-${m.index}`} x={m.index} y={y} width={m[0].length} height={1} fill={fill} />))}
    </svg>
  );
}

function HallmarkSvg({ seed, scale }: { seed: string; scale: number }) {
  return (
    <svg width={15 * scale} height={15 * scale} viewBox="0 0 15 15" shapeRendering="crispEdges">
      {hallmarkPixels(seed).map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={INK} />)}
    </svg>
  );
}

/* ---- fonts: bundled WOFF files, since next/font does not reach ImageResponse ---- */

const fontDir = join(process.cwd(), "src/og/fonts");
let fonts: Promise<{ name: string; data: Buffer; weight: 400; style: "normal" }[]> | null = null;
function loadFonts() {
  fonts ??= Promise.all(
    [
      ["Plex Sans", "ibm-plex-sans-latin-400-normal.woff"],
      ["Plex Mono", "ibm-plex-mono-latin-400-normal.woff"],
      ["Pixelify", "pixelify-sans-latin-400-normal.woff"],
    ].map(async ([name, file]) => ({ name, data: await readFile(join(fontDir, file)), weight: 400 as const, style: "normal" as const })),
  );
  return fonts;
}

/* ---- the card: design A, text on the left and the forge on the right ---- */

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ fontSize: 22, color: MUTED, lineHeight: "30px" }}>{k}</div>
      <div style={{ fontFamily: "Plex Mono", fontSize: 36, lineHeight: "46px" }}>{v}</div>
    </div>
  );
}

function Frame({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div style={{ width: SIZE.width, height: SIZE.height, display: "flex", background: PAPER, color: INK, fontFamily: "Plex Sans", padding: "60px 52px 52px 72px" }}>
      <div style={{ width: 524, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Grid rows={ANVIL} scale={3} />
          <div style={{ fontFamily: "Pixelify", fontSize: 32 }}>Poolsmith</div>
        </div>
        {left}
        <div style={{ fontFamily: "Plex Mono", fontSize: 22, color: MUTED }}>poolsmith.xyz</div>
      </div>
      <div style={{ flex: 1, display: "flex", alignItems: "flex-end", justifyContent: "flex-end" }}>{right}</div>
    </div>
  );
}

const forge = (piece: ReturnType<typeof pieceRulesFor> | null) => <BufSvg buf={stageFrame("home", piece)} scale={4} />;

function facts(items: [string, string][]) {
  return (
    <div style={{ display: "flex", gap: 40, marginTop: "auto", marginBottom: 26 }}>
      {items.map(([k, v]) => <Fact key={k} k={k} v={v} />)}
    </div>
  );
}

/** The left side under the brand: one column that fills the height, so the facts can sit at its foot. */
const COL = { display: "flex", flexDirection: "column", flex: 1 } as const;

const signed = (pct: number) => `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${fmtPct(Math.abs(pct))}%`;

/** The site card, or a page's card with its own headline over the site's figures. */
export async function siteCard(data: ShareData | null, headline = "Earn on your ETH and USDC, with no manager.") {
  const left = (
    <div style={COL}>
      <div style={{ fontSize: headline.length > 30 ? 56 : 72, lineHeight: headline.length > 30 ? "62px" : "78px", letterSpacing: -1.2, marginTop: 52 }}>{headline}</div>
      {data ? facts([["Strategies", String(data.strategies.length)], ["Deposited", usd(data.tvl)], ["Live on", "Unichain"]]) : <div style={{ marginTop: "auto" }} />}
    </div>
  );
  return image(<Frame left={left} right={forge(null)} />);
}

/** A strategy's card: its hallmark and name, its record against holding, and its piece on the anvil. */
export async function strategyCard(data: ShareData | null, id: number) {
  const s = data?.strategies.find((x) => x.id === id);
  if (!s) return siteCard(null, `Strategy #${id}`);
  const tone = s.recordPct === null ? MUTED : s.recordPct > 0 ? UP : s.recordPct < 0 ? DOWN : INK;
  const left = (
    <div style={COL}>
      <div style={{ display: "flex", alignItems: "center", gap: 20, marginTop: 52 }}>
        <HallmarkSvg seed={s.hallmark} scale={4} />
        <div style={{ fontSize: s.name.length > 14 ? 44 : 58, letterSpacing: -1 }}>{s.name}</div>
      </div>
      <div style={{ fontFamily: "Plex Mono", fontSize: s.recordPct === null ? 56 : 100, lineHeight: "108px", color: tone, marginTop: 24, letterSpacing: -3 }}>
        {s.recordPct === null ? "No record yet" : signed(s.recordPct)}
      </div>
      <div style={{ fontSize: 24, color: MUTED }}>against just holding, since launch</div>
      {facts([["Live for", daysText(Math.max(0, (data?.now ?? 0) - s.launchedAt))], ["Creator's cut", `${fmtPct(s.royaltyE6 / 10_000)}%`]])}
    </div>
  );
  return image(<Frame left={left} right={forge(pieceRulesFor(s.hallmark, s))} />);
}

/** A smith's card: the address, the rank in words, and the portrait wearing that rank's gear. */
export async function smithCard(data: ShareData | null, address: string) {
  const m = data?.smiths.find((x) => x.address.toLowerCase() === address.toLowerCase());
  const left = (
    <div style={COL}>
      <div style={{ fontFamily: "Plex Mono", fontSize: 56, marginTop: 52 }}>{shortAddress(address)}</div>
      <div style={{ fontFamily: "Plex Mono", fontSize: 96, lineHeight: "104px", marginTop: 16, letterSpacing: -2 }}>{m ? m.rank : "Smith"}</div>
      {m ? facts([["Strategies forged", String(m.forged)], ["Depositors", String(m.depositors)]]) : <div style={{ marginTop: "auto" }} />}
    </div>
  );
  const portrait = (
    <div style={{ display: "flex", marginRight: 40, marginBottom: 120 }}>
      <BufSvg buf={portraitBuf(address, m ? GEAR[m.rank] : "none")} scale={16} />
    </div>
  );
  return image(<Frame left={left} right={portrait} />);
}

/** Renders a card; if anything in it fails, the plain site card is drawn instead, so a link never shows a broken preview. */
async function image(node: ReactNode, fallback = true): Promise<Response> {
  try {
    const res = new ImageResponse(node as ReactElement, { ...SIZE, fonts: await loadFonts() });
    // ImageResponse renders lazily; reading it here surfaces a rendering error while the fallback can still be sent.
    const body = await res.arrayBuffer();
    return new Response(body, { headers: res.headers, status: res.status });
  } catch (e) {
    console.warn(`share card failed (${e instanceof Error ? e.message : e}); sending the plain card`);
    if (!fallback) throw e;
    return image(<Frame left={<div style={COL} />} right={forge(null)} />, false);
  }
}
