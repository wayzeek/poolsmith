import { Buf, C, PALETTE } from "./buf.ts";
import { hash53, seedBytes } from "./hash.ts";
import { ticksToPct } from "../rules.ts";
import type { ConfigData } from "../types.ts";

const { STEEL, BONE, IRON, WOOD, WOOD_DARK: WOD } = C;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** What a piece is made from: the hallmark (identity), the band width and the share held full-range. */
export type PieceRules = { seed: string; widthPct: number; floorPct: number };

/** Up and down width of a band of ±w percent, summed, in percent of today's price. */
export function totalWidthPct(w: number): number {
  return w + (1 - 1 / (1 + w / 100)) * 100;
}

const MARKS = [
  ["###", "#.#", "###"],
  ["###", "###", "###"],
  [".#.", "###", ".#."],
  ["#.#", ".#.", "#.#"],
];

const CACHE = new Map<string, Buf>();

/**
 * A weapon or tool made from a strategy's rules: its length is the band width (one pixel per 0.3% of total range, plus
 * a handle), its thickness is the full-range share, and everything else comes from the hallmark: one of six families
 * (sword, broad blade, spear, sabre, axe, war hammer), the pommel, the guard, the grip wrap, a blue gem and an engraved
 * fuller. The same rules always give the same piece. `stamp` is how many of the four hallmark marks are struck into it.
 */
export function pieceBuf(r: PieceRules, stamp = 0): Buf {
  const key = `${r.seed}|${r.widthPct}|${r.floorPct}#${stamp}`;
  const hit = CACHE.get(key);
  if (hit) return hit;
  const h = seedBytes(r.seed);
  const fam = h[0] % 6;
  const Lb = clamp(Math.round(totalWidthPct(r.widthPct) / 0.3), 8, 64);
  const T = 14 + Lb;
  const w = Math.max(5, 3 + 2 * Math.round((r.floorPct / 100) * 8));
  const cx = 7;
  const GEM = 6;
  const GEM_DARK = 7;
  const b = new Buf(15, T);
  const wrap = h[2] % 3; // 0 wood, 1 iron, 2 wood with blue bands
  const shaft = (y0: number, y1: number, gripLen = 8) => {
    for (let y = y0; y < y1; y++) {
      const grip = y < y0 + gripLen;
      const band = grip && (y - y0) % 3 === 1;
      const base = grip ? (wrap === 1 ? IRON : WOOD) : IRON;
      b.rect(cx - 1, y, 3, 1, base);
      b.set(cx - 1, y, grip ? (wrap === 1 ? STEEL : WOD) : STEEL);
      if (band) b.set(cx, y, wrap === 2 ? GEM : wrap === 1 ? STEEL : WOD);
    }
  };
  const pommel = () => {
    const k = h[3] % 4;
    if (k === 1) {
      b.rect(cx - 1, 0, 3, 1, STEEL);
      b.rect(cx - 2, 1, 5, 1, STEEL);
      b.set(cx - 2, 1, IRON);
      b.set(cx + 2, 1, IRON);
    } else if (k === 2) {
      b.rect(cx - 1, 0, 3, 2, IRON);
      b.set(cx, 0, 255);
    } else {
      b.rect(cx - 1, 0, 3, 2, STEEL);
      if (k === 3) {
        b.set(cx, 0, GEM);
        b.set(cx, 1, GEM_DARK);
      }
    }
  };
  const guard = (y: number, gw: number) => {
    const k = h[1] % 4;
    const x0 = cx - (gw >> 1);
    if (k === 3) {
      b.rect(cx - 2, y - 1, 5, 4, IRON);
      b.rect(cx - 2, y - 1, 5, 1, STEEL);
    } else {
      b.rect(x0, y, gw, 2, IRON);
      b.rect(x0, y, gw, 1, STEEL);
      if (k === 1) {
        b.set(x0, y + 2, IRON);
        b.set(x0 + gw - 1, y + 2, IRON);
      } else if (k === 2) {
        b.set(x0, y - 1, IRON);
        b.set(x0 + gw - 1, y - 1, IRON);
      }
    }
    if (h[4] % 3 === 0) {
      b.set(cx, y, GEM);
      b.set(cx, y + 1, GEM_DARK);
    }
  };
  const leaf = (y0: number, len: number, ww: number, pk: number) => {
    for (let j = 0; j < len; j++) {
      const f = j / Math.max(1, len - 1);
      const half = f < pk ? (f / pk) * ((ww + 1) / 2) : ((1 - f) / (1 - pk)) * ((ww + 1) / 2);
      // The blade leaves the guard at full tang width, so it never looks detached; only the tip narrows to a point.
      const n = j < len - 2 ? Math.max(3, 2 * Math.round(half) + 1) : 2 * Math.round(half) + 1;
      const x0 = cx - (n >> 1);
      b.rect(x0, y0 + j, n, 1, STEEL);
      b.set(x0, y0 + j, BONE);
      if (n >= 3) b.set(x0 + n - 1, y0 + j, IRON);
    }
  };
  const fuller = (y0: number, y1: number) => {
    if (h[7] % 2 === 0) return;
    for (let y = y0; y < y1; y++) if (b.get(cx - 1, y) === STEEL && b.get(cx + 1, y) !== 255) b.set(cx, y, IRON);
  };
  pommel();
  if (fam === 0) {
    shaft(2, 10);
    guard(10, 9 + 2 * (h[1] % 3));
    const bw = Math.min(11, w);
    for (let y = 12; y < T; y++) {
      const left = T - y;
      let ww = bw;
      if (left <= (bw + 1) >> 1) ww = Math.max(1, left * 2 - 1);
      const x0 = cx - (ww >> 1);
      b.rect(x0, y, ww, 1, STEEL);
      b.set(x0, y, BONE);
      if (ww >= 3) b.set(x0 + ww - 1, y, IRON);
    }
    fuller(14, T - (bw >> 1) - 2);
  } else if (fam === 1) {
    shaft(2, 10);
    guard(10, 11);
    leaf(12, T - 12, Math.min(13, w + 4), 0.3);
    fuller(15, T - 6);
  } else if (fam === 2) {
    const hl = Math.min(T - 14, 12 + w);
    shaft(2, T - hl);
    b.rect(cx - 2, T - hl - 1, 5, 2, IRON);
    b.rect(cx - 2, T - hl - 1, 5, 1, STEEL);
    if (h[4] % 3 === 0) b.set(cx, T - hl - 1, GEM);
    leaf(T - hl + 1, hl - 1, Math.min(9, w + 2), 0.35);
  } else if (fam === 3) {
    shaft(2, 10);
    guard(10, 9);
    // The knuckle bow hangs off the cross-guard's tip; a disc guard has no tip to hang it from.
    if (h[1] % 4 !== 3) b.rect(cx + 4, 9, 1, 3, IRON);
    const len = T - 12;
    const bw = Math.min(9, w + 1);
    for (let j = 0; j < len; j++) {
      const f = j / Math.max(1, len - 1);
      const off = Math.round(3 * f * f);
      const left = len - j;
      let ww = bw;
      if (left <= bw) ww = Math.max(1, left);
      const x0 = cx - (bw >> 1) + off;
      b.rect(x0, 12 + j, ww, 1, STEEL);
      b.set(x0, 12 + j, BONE);
      b.set(x0 + ww - 1, 12 + j, IRON);
    }
  } else if (fam === 4) {
    // Axe: a long haft with a steel head at the far end; the bite widens with the safety share.
    shaft(2, T, 8);
    const hh = Math.min(T - 12, 8 + (w >> 1));
    const y0 = T - hh - 1;
    // at most 5 so the head and its edge stay inside the 15-pixel-wide sprite
    const bite = Math.min(5, 3 + (w >> 1));
    b.rect(cx - 1, y0 + 1, 3, hh - 2, IRON);
    for (let j = 0; j < hh; j++) {
      const f = j / Math.max(1, hh - 1);
      const reach = Math.max(2, Math.round(bite * (0.4 + 0.6 * Math.sin(Math.PI * f))));
      b.rect(cx + 2, y0 + j, reach, 1, STEEL);
      b.set(cx + 1 + reach, y0 + j, BONE);
      if (j === 0 || j === hh - 1) b.rect(cx + 2, y0 + j, reach, 1, IRON);
    }
    b.rect(cx - 3, y0 + (hh >> 1) - 1, 2, 3, IRON);
    if (h[4] % 3 === 0) b.set(cx + 3, y0 + (hh >> 1), GEM);
  } else {
    // War hammer: a long haft with a heavy block at the far end, and a spike on the back.
    shaft(2, T, 8);
    const hw = Math.min(13, w + 4);
    const y0 = T - 6;
    b.rect(cx - (hw >> 1), y0, hw, 5, IRON);
    b.rect(cx - (hw >> 1), y0, hw, 1, STEEL);
    b.rect(cx - (hw >> 1), y0 + 1, 1, 4, STEEL);
    if (h[4] % 3 === 0) b.set(cx, y0 + 2, GEM);
    b.rect(cx, T - 1, 1, 1, IRON);
  }
  for (let i = 0; i < stamp; i++) {
    const y = T - 6 - (i + 1) * 4;
    if (y < 12) break;
    const off = fam === 3 ? Math.round(3 * Math.pow((y - 12) / Math.max(1, T - 12), 2)) : 0;
    b.map(cx - 1 + off, y, MARKS[h[8 + i] % 4], { "#": 0 });
  }
  CACHE.set(key, b);
  return b;
}

/** Colour remap for a piece at a heat from 0 (cold steel) to 1 (white hot). */
export function heatMap(h: number): number[] {
  const m = PALETTE.map((_, i) => i);
  if (h > 0.66) {
    m[STEEL] = C.HOT;
    m[BONE] = C.HOT;
    m[IRON] = C.FLAME;
    m[WOOD] = C.EMBER;
    m[WOD] = C.EMBER;
  } else if (h > 0.33) {
    m[STEEL] = C.FLAME;
    m[BONE] = C.HOT;
    m[IRON] = C.FIRE;
    m[WOD] = C.EMBER;
  } else if (h > 0.08) {
    m[STEEL] = 3;
    m[BONE] = 4;
    m[IRON] = 2;
  }
  return m;
}

/** What a smith wears on their head is their rank, and nothing else draws headwear, so rank reads at any size. */
export type Headwear = "none" | "bandana" | "goggles" | "helmet";

/**
 * A smith's head generated from an address: the same address always gives the same face. Head only, cropped square
 * (14 by 14), so at whole-pixel scales it sits on one line of text. The headwear comes from the smith's rank, all in
 * blue ink: a knotted bandana for Apprentice, forge goggles pushed up for Journeyman, a horned smith's helmet for Master.
 */
export function portraitBuf(address: string, headwear: Headwear = "none"): Buf {
  const [a, c] = hash53(address.toLowerCase());
  const v = (i: number) => ((i < 4 ? a : c) >>> ((i % 4) * 8)) & 255;
  const b = new Buf(16, 16);
  const skin = v(0) % 2 ? 4 : 3;
  const hair = [0, 1, 2][v(1) % 3];
  const hs = v(2) % 3;
  const bd = v(3) % 4;
  const brow = v(5) % 2;
  const eyes = v(6) % 2; // 0 dots, 1 wide
  const mark = v(7) % 4; // 0 none, 1 scar, 2 soot smudge, 3 sideburns
  b.rect(3, 3, 10, 11, skin);
  b.rect(2, 6, 1, 3, skin);
  b.rect(13, 6, 1, 3, skin);
  if (hs === 0) b.rect(3, 2, 10, 2, hair);
  else if (hs === 1) {
    b.rect(3, 2, 10, 3, hair);
    b.rect(3, 2, 2, 7, hair);
    b.rect(11, 2, 2, 7, hair);
  } else {
    b.rect(3, 2, 10, 2, hair);
    b.rect(2, 2, 2, 11, hair);
    b.rect(12, 2, 2, 11, hair);
  }
  if (eyes === 1) {
    b.rect(5, 7, 2, 1, 0);
    b.rect(9, 7, 2, 1, 0);
  } else {
    b.set(6, 7, 0);
    b.set(9, 7, 0);
  }
  if (mark === 1) b.rect(11, 8, 1, 3, 2);
  else if (mark === 2) b.rect(4, 10, 2, 1, 2);
  else if (mark === 3) {
    b.rect(3, 6, 1, 4, hair);
    b.rect(12, 6, 1, 4, hair);
  }
  if (brow) {
    b.rect(5, 6, 3, 1, 0);
    b.rect(8, 6, 3, 1, 0);
  }
  b.set(8, 9, skin === 4 ? 3 : 2);
  if (bd === 1) b.rect(5, 11, 6, 3, hair);
  else if (bd === 2) {
    b.rect(4, 10, 8, 4, hair);
    b.rect(6, 10, 4, 1, skin);
  } else if (bd === 3) b.rect(5, 10, 6, 1, hair);
  b.rect(6, 12, 4, 1, bd === 0 ? 2 : 0);
  // Rank gear, all in the one blue so rank stands out at any size. Drawn in buffer coordinates (the crop is one in).
  if (headwear === "bandana") {
    b.rect(3, 3, 10, 3, 6);
    b.rect(3, 3, 10, 1, 7);
    b.set(5, 4, 9);
    b.set(8, 5, 9);
    b.set(11, 4, 9);
    b.set(13, 4, 6);
    b.set(14, 5, 7);
    b.set(13, 6, 7);
    b.set(14, 7, 6);
  } else if (headwear === "goggles") {
    b.rect(2, 4, 12, 1, 7);
    b.rect(4, 3, 4, 3, 6);
    b.rect(9, 3, 4, 3, 6);
    b.rect(5, 4, 2, 1, 9);
    b.rect(10, 4, 2, 1, 9);
  } else if (headwear === "helmet") {
    b.rect(4, 1, 8, 3, 6);
    b.rect(6, 1, 4, 1, 8);
    b.rect(3, 4, 10, 1, 7);
    b.set(3, 3, 6);
    b.set(2, 2, 6);
    b.set(2, 1, 8);
    b.set(1, 1, 9);
    b.set(12, 3, 6);
    b.set(13, 2, 6);
    b.set(13, 1, 8);
    b.set(14, 1, 9);
    b.set(8, 2, 9);
  }
  // crop to the head: 14 by 14, columns 1 to 14 and rows 1 to 14
  const out = new Buf(14, 14);
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) out.d[y * 14 + x] = b.d[(y + 1) * 16 + (x + 1)];
  return out;
}

/**
 * The hallmark: four pixel punches, each a solid shape (0 octagon, 1 round, 2 shield, 3 house) with one glyph knocked
 * out (0 dot, 1 cross, 2 saltire, 3 ring, 4 bars), all taken from the hallmark's own hash.
 */
export function hallmarkMarks(seed: string): { shape: number; glyph: number }[] {
  const [a, b] = hash53(seed);
  const h = [a, b, a ^ (b >>> 3), b ^ (a >>> 5)];
  return h.map((n) => ({ shape: (n >>> 3) & 3, glyph: (n >>> 7) % 5 }));
}

/** The piece for a strategy: its hallmark gives the family and details, its band and floor give the size. */
export function pieceRulesFor(hallmark: string, c: Pick<ConfigData, "halfWidth" | "floorShareE6">): PieceRules {
  return { seed: hallmark.toLowerCase(), widthPct: ticksToPct(c.halfWidth), floorPct: c.floorShareE6 / 10_000 };
}
