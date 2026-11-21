"use client";

import { useEffect, useRef } from "react";
import { Buf, flipYBuf, paintBuf, rotateBuf } from "@/lib/art/buf";
import { HowScene } from "@/lib/art/scene";
import { hallmarkMarks, pieceBuf, portraitBuf, type Headwear, type PieceRules } from "@/lib/art/pieces";
import { useCreatorRank } from "@/lib/hooks";
import type { CreatorRank } from "@/lib/stats";
import { miniSmith, Stage, type StageKind } from "@/lib/art/stage";
import { Tip } from "./Tip";

const HEADWEAR: Record<CreatorRank | "none", Headwear> = { none: "none", Apprentice: "bandana", Journeyman: "goggles", Master: "helmet" };
/** The gear a rank wears, for showing ranks without a real smith. */
export const gearOf = (rank: CreatorRank): Headwear => HEADWEAR[rank];

/* ---- hallmark: four pixel punches in a 2 by 2 block, each a solid shape with one glyph knocked out ---- */
const PUNCH: { m: string[]; at: [number, number] }[] = [
  { m: [".#####.", "#######", "#######", "#######", "#######", "#######", ".#####."], at: [2, 2] },
  { m: ["..###..", ".#####.", "#######", "#######", "#######", ".#####.", "..###.."], at: [2, 2] },
  { m: ["#######", "#######", "#######", "#######", ".#####.", "..###..", "...#..."], at: [2, 1] },
  { m: ["...#...", "..###..", ".#####.", "#######", "#######", "#######", "#######"], at: [2, 3] },
];
const KNOCK: string[][] = [
  ["...", ".#.", "..."],
  [".#.", "###", ".#."],
  ["#.#", ".#.", "#.#"],
  ["###", "#.#", "###"],
  ["###", "...", "###"],
];

/** The pixels of a hallmark on a 15 by 15 grid: ink where the punches are, minus the knocked-out glyphs. */
function hallmarkPixels(seed: string): [number, number][] {
  const out: [number, number][] = [];
  hallmarkMarks(seed).forEach((mk, i) => {
    const ox = (i % 2) * 8;
    const oy = Math.floor(i / 2) * 8;
    const { m, at } = PUNCH[mk.shape];
    const g = KNOCK[mk.glyph];
    m.forEach((row, y) =>
      [...row].forEach((c, x) => {
        if (c !== "#") return;
        const gx = x - at[0];
        const gy = y - at[1];
        if (gx >= 0 && gx < 3 && gy >= 0 && gy < 3 && g[gy][gx] === "#") return;
        out.push([ox + x, oy + y]);
      }),
    );
  });
  return out;
}

/**
 * The hallmark stamp of a strategy: the same rules always strike the same four punches. Drawn at a whole-pixel scale of
 * its 15 by 15 grid, the nearest to `size` (24 gives 30px, 40 or 48 gives 45px).
 */
export function Hallmark({ seed, size = 32 }: { seed: string; size?: number }) {
  const px = 15 * Math.max(1, Math.round(size / 15));
  return (
    <Tip text="Hallmark: struck from this strategy's exact rules. The same rules always give the same mark, and a later copy is labelled as one.">
      <svg className="hm" width={px} height={px} viewBox="0 0 15 15" shapeRendering="crispEdges" role="img" aria-label="Hallmark">
        <path fill="var(--ink)" d={hallmarkPixels(seed).map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")} />
      </svg>
    </Tip>
  );
}

/* ---- pixel canvases ---- */
function useCanvasOf(make: () => Buf, key: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const cv = document.createElement("canvas");
    paintBuf(cv, make());
    host.replaceChildren(cv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return ref;
}

/**
 * A finished piece with its four marks struck, drawn from the strategy's rules alone, so nothing is stored. "flat" lies
 * it on its side; "up" stands it tip up, as on a rack.
 */
export function PieceSprite({ piece, pose = "flat" }: { piece: PieceRules; pose?: "flat" | "up" }) {
  const key = `${piece.seed}|${piece.widthPct}|${piece.floorPct}|${pose}`;
  const ref = useCanvasOf(() => (pose === "up" ? flipYBuf(pieceBuf(piece, 4)) : rotateBuf(pieceBuf(piece, 4))), key);
  return <span ref={ref} className="piece" data-d="piece" />;
}

/**
 * The smith generated from an address: the same address always gives the same face. Two sizes, both whole pixel
 * scales of the 16 by 20 sprite: "sm" is 2x (32 by 40) for rows and bylines, "lg" is 4x (64 by 80) for a creator's page.
 */
export function Portrait({ address, size = "sm", gear }: { address: string; size?: "sm" | "lg"; /** Shows this gear instead of the address's own rank, for explaining ranks. */ gear?: Headwear }) {
  const rank = useCreatorRank(address);
  const headwear: Headwear = gear ?? HEADWEAR[rank ?? "none"];
  const ref = useCanvasOf(() => portraitBuf(address, headwear), `${address}|${headwear}`);
  return <span ref={ref} className={`portrait ${size}`} data-d="portrait" title={gear ? undefined : address} />;
}

/* ---- the living scene: one shared animation loop for every mounted stage ---- */
const live = new Set<Stage>();
let loopOn = false;
let last = 0;
function loop(now: number) {
  if (live.size === 0) {
    loopOn = false;
    return;
  }
  requestAnimationFrame(loop);
  if (now - last < 80) return;
  last = now;
  live.forEach((s) => {
    if (s.cv.isConnected && !s.reduced) s.tick(now);
  });
}
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export type StageProps = {
  kind: StageKind;
  /** The piece on the anvil; changing it makes the smith strike once and swap it. */
  piece?: PieceRules | null;
  /** Hammer steadily: a transaction is pending. */
  hammering?: boolean;
  /** When set, the piece is quenched and its four marks are struck once for this id. */
  finishId?: string | null;
  /** The ETH price source is out of date: the forge burns low. */
  stale?: boolean;
  scale?: 2 | 3 | 4;
  /** Each change makes the smith strike once, for a click on the scene. */
  strike?: number;
};

export function StageCanvas({ kind, piece, hammering, finishId, stale, scale = 3, strike = 0 }: StageProps) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);

  useEffect(() => {
    const st = new Stage(kind, reducedMotion());
    stage.current = st;
    host.current?.replaceChildren(st.cv);
    live.add(st);
    if (!loopOn) {
      loopOn = true;
      requestAnimationFrame(loop);
    }
    return () => {
      live.delete(st);
      st.cv.remove();
      stage.current = null;
    };
  }, [kind]);

  useEffect(() => {
    stage.current?.cv.classList.toggle("px4", scale === 4);
    stage.current?.cv.classList.toggle("px2", scale === 2);
  }, [scale, kind]);
  useEffect(() => {
    if (stage.current) stage.current.hammering = !!hammering;
  }, [hammering, kind]);
  useEffect(() => {
    if (stage.current) stage.current.stale = !!stale;
  }, [stale, kind]);

  const seed = piece ? `${piece.seed}|${piece.widthPct}|${piece.floorPct}` : "";
  useEffect(() => {
    const st = stage.current;
    if (!st) return;
    if (!piece) {
      st.piece = null;
      st.pieceSeed = "";
    } else if (!st.piece) {
      st.piece = piece;
      st.pieceSeed = seed;
    } else if (seed !== st.pieceSeed) {
      st.pieceSeed = seed;
      st.hit(() => {
        st.piece = piece;
      });
    }
    st.draw(performance.now());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, kind]);
  useEffect(() => {
    if (finishId) stage.current?.finish(finishId);
  }, [finishId, kind]);
  useEffect(() => {
    if (strike) stage.current?.hit();
  }, [strike]);

  return <div className="stage" ref={host} aria-hidden="true" />;
}

/** The tiny hammering smith in the pending toast. */
export function MiniSmith() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      if (ref.current) paintBuf(ref.current, miniSmith(frame));
    };
    draw();
    if (reducedMotion()) return;
    const t = setInterval(() => {
      frame = 1 - frame;
      draw();
    }, 330);
    return () => clearInterval(t);
  }, []);
  return <span className="mini" aria-hidden="true"><canvas ref={ref} /></span>;
}

/**
 * The "How it works" scene: one drawing on one ground line. `ahead` tips the scale and decides whether the purse gets a
 * coin. Under reduced motion it is static.
 */
export function HowSceneCanvas({ ahead }: { ahead: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<HowScene | null>(null);
  useEffect(() => {
    const sc = new HowScene(reducedMotion());
    scene.current = sc;
    host.current?.replaceChildren(sc.cv);
    if (reducedMotion()) {
      sc.setAhead(true);
      sc.draw(performance.now());
      return () => void (scene.current = null);
    }
    const t = setInterval(() => sc.tick(performance.now()), 70);
    return () => {
      clearInterval(t);
      scene.current = null;
    };
  }, []);
  useEffect(() => {
    scene.current?.setAhead(ahead);
  }, [ahead]);
  return <div className="howscene" ref={host} role="img" aria-label="A smith forges a blade, a pool earns trading fees, and a scale compares your money with holding" />;
}
