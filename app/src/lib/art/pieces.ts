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
 * a handle), its thickness is the full-range share, and its family and details come from the hallmark.
 * `stamp` is how many of the four hallmark marks are struck into the blade.
 */
export function pieceBuf(r: PieceRules, stamp = 0): Buf {
  const key = `${r.seed}|${r.widthPct}|${r.floorPct}#${stamp}`;
  const hit = CACHE.get(key);
  if (hit) return hit;
  const h = seedBytes(r.seed);
  const fam = h[0] % 4;
  const Lb = clamp(Math.round(totalWidthPct(r.widthPct) / 0.3), 8, 64);
  const T = 14 + Lb;
  const w = Math.max(5, 3 + 2 * Math.round((r.floorPct / 100) * 8));
  const cx = 7;
  const b = new Buf(15, T);
  const punch = (x: number, y: number) => {
    const bits = (h[5] << 8) | h[6];
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 2; i++)
        if ((bits >> (j * 2 + i)) & 1) {
          b.set(x + i, y + j, IRON);
          b.set(x + 2 - i, y + j, IRON);
        }
    b.set(x + 1, y + 1, IRON);
  };
  const shaft = (y0: number, y1: number) => {
    for (let y = y0; y < y1; y++) {
      const grip = y < y0 + 8;
      b.rect(cx - 1, y, 3, 1, grip ? WOOD : IRON);
      b.set(cx - 1, y, grip ? WOD : STEEL);
      if (grip && (y - y0) % (3 + (h[2] % 2)) === 1) b.set(cx, y, WOD);
    }
  };
  const leaf = (y0: number, len: number, ww: number, pk: number) => {
    for (let j = 0; j < len; j++) {
      const f = j / Math.max(1, len - 1);
      const half = f < pk ? (f / pk) * ((ww + 1) / 2) : ((1 - f) / (1 - pk)) * ((ww + 1) / 2);
      const n = 2 * Math.round(half) + 1;
      const x0 = cx - (n >> 1);
      b.rect(x0, y0 + j, n, 1, STEEL);
      b.set(x0, y0 + j, BONE);
      if (n >= 3) b.set(x0 + n - 1, y0 + j, IRON);
    }
  };
  b.rect(cx - 1, 0, 3, 2, STEEL);
  if (fam === 0) {
    shaft(2, 10);
    const gw = 9 + 2 * (h[1] % 3);
    b.rect(cx - (gw >> 1), 10, gw, 2, IRON);
    b.rect(cx - (gw >> 1), 10, gw, 1, STEEL);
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
  } else if (fam === 1) {
    shaft(2, 10);
    b.rect(cx - 5, 10, 11, 2, IRON);
    b.rect(cx - 5, 10, 11, 1, STEEL);
    b.rect(cx - 6, 11, 1, 2, IRON);
    b.rect(cx + 6, 11, 1, 2, IRON);
    leaf(12, T - 12, Math.min(13, w + 4), 0.3);
  } else if (fam === 2) {
    const hl = Math.min(T - 14, 12 + w);
    shaft(2, T - hl);
    b.rect(cx - 2, T - hl - 1, 5, 2, IRON);
    b.rect(cx - 2, T - hl - 1, 5, 1, STEEL);
    leaf(T - hl + 1, hl - 1, Math.min(9, w + 2), 0.35);
  } else {
    shaft(2, 10);
    b.rect(cx - 4, 10, 9, 2, IRON);
    b.rect(cx - 4, 10, 9, 1, STEEL);
    b.rect(cx + 4, 9, 1, 3, IRON);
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
  }
  if (fam === 2) punch(cx - 1, Math.max(14, T - 18));
  for (let i = 0; i < stamp; i++) {
    const y = T - 6 - (i + 1) * 4;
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
    m[STEEL] = 9;
    m[BONE] = 9;
    m[IRON] = 8;
    m[WOOD] = 7;
    m[WOD] = 7;
  } else if (h > 0.33) {
    m[STEEL] = 8;
    m[BONE] = 9;
    m[IRON] = 6;
    m[WOD] = 7;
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
 * blue: a knotted bandana for Apprentice, forge goggles pushed up for Journeyman, a horned smith's helmet for Master.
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
