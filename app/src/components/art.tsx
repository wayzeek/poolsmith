"use client";

import { useEffect, useRef } from "react";
import { Buf, paintBuf, rotateBuf } from "@/lib/art/buf";
import { hallmarkMarks, pieceBuf, portraitBuf, type PieceRules } from "@/lib/art/pieces";
import { miniSmith, Stage, type StageKind } from "@/lib/art/stage";
import { HowScene } from "@/lib/art/scene";

/* ---- hallmark: four stamps, each a solid shape with one glyph punched out ---- */
const SHAPES: ((x: number, y: number) => React.ReactElement)[] = [
  (x, y) => <circle cx={x + 5} cy={y + 5} r={4.8} />,
  (x, y) => <rect x={x + 0.4} y={y + 0.4} width={9.2} height={9.2} />,
  (x, y) => <polygon points={`${x + 5},${y} ${x + 10},${y + 5} ${x + 5},${y + 10} ${x},${y + 5}`} />,
  (x, y) => <polygon points={`${x + 5},${y + 0.4} ${x + 9.8},${y + 9.4} ${x + 0.2},${y + 9.4}`} />,
];
const GLYPHS: ((x: number, y: number) => React.ReactElement)[] = [
  (x, y) => <circle cx={x + 5} cy={y + 5.6} r={1.5} />,
  (x, y) => <rect x={x + 2.8} y={y + 4.9} width={4.4} height={1.4} />,
  (x, y) => <rect x={x + 4.3} y={y + 3} width={1.4} height={4.8} />,
  (x, y) => <path d={`M${x + 2.9} ${y + 5.6}h4.2M${x + 5} ${y + 3.5}v4.2`} strokeWidth={1.3} fill="none" />,
  (x, y) => <circle cx={x + 5} cy={y + 5.6} r={1.9} fill="none" strokeWidth={1.1} />,
];

/** The hallmark stamp of a strategy: the same rules always give the same four stamps. */
export function Hallmark({ seed, size = 32 }: { seed: string; size?: number }) {
  const marks = hallmarkMarks(seed);
  return (
    <svg className="hm" width={size} height={size} viewBox="0 0 22 22" role="img" aria-label="Hallmark: four stamps that identify these exact rules">
      <g fill="var(--ink)">
        {marks.map((m, i) => (
          <g key={i}>{SHAPES[m.shape]((i % 2) * 12, Math.floor(i / 2) * 12)}</g>
        ))}
      </g>
      <g fill="var(--paper)" stroke="var(--paper)">
        {marks.map((m, i) => (
          <g key={i}>{GLYPHS[m.glyph]((i % 2) * 12, Math.floor(i / 2) * 12)}</g>
        ))}
      </g>
    </svg>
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

/** A finished piece, drawn lying flat, with its four marks struck. */
export function PieceSprite({ piece }: { piece: PieceRules }) {
  const key = `${piece.seed}|${piece.widthPct}|${piece.floorPct}`;
  const ref = useCanvasOf(() => rotateBuf(pieceBuf(piece, 4)), key);
  return <span ref={ref} className="piece" data-d="piece" />;
}

/**
 * The smith generated from an address: the same address always gives the same face. Two sizes, both whole pixel
 * scales of the 16 by 20 sprite: "sm" is 2x (32 by 40) for rows and bylines, "lg" is 4x (64 by 80) for a creator's page.
 */
export function Portrait({ address, size = "sm" }: { address: string; size?: "sm" | "lg" }) {
  const ref = useCanvasOf(() => portraitBuf(address), address);
  return <span ref={ref} className={`portrait ${size}`} data-d="portrait" title={address} />;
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
};

export function StageCanvas({ kind, piece, hammering, finishId, stale, scale = 3 }: StageProps) {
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
