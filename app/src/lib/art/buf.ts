/**
 * A tiny indexed-colour pixel buffer. Colours are indexes into PALETTE: ink, lighter inks, greys and paper (0 to 5), the
 * one blue in four steps for fire, hot metal, sparks, gems and rank gear (6 to 9), and USDC's brand blue for its coin
 * (10). 255 is transparent. Everything pixel-art in the app is drawn into one of these.
 */
export const PALETTE = ["#0b0c10", "#2e303a", "#555761", "#8b8d99", "#b9bac2", "#fafaf7", "#2338d9", "#1b2cae", "#7b8aea", "#d6dbff", "#2775ca"] as const;
export const RGB: number[][] = PALETTE.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));

/** Palette roles, so drawing code reads as materials rather than numbers. */
export const C = {
  SOOT: 0,
  STONE_DARK: 0,
  STONE: 2,
  STONE_LIGHT: 3,
  BONE: 5,
  IRON: 1,
  STEEL: 4,
  WOOD_DARK: 0,
  WOOD: 3,
  EMBER: 7,
  FIRE: 6,
  FLAME: 8,
  HOT: 9,
  SKIN: 4,
  WATER: 4,
  USDC: 10,
} as const;

export const EMPTY = 255;

export class Buf {
  w: number;
  h: number;
  d: Uint8Array;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h).fill(EMPTY);
  }
  set(x: number, y: number, c: number) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = c;
  }
  /** The colour at a pixel, or EMPTY outside the buffer. */
  get(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.d[y * this.w + x] : EMPTY;
  }
  rect(x: number, y: number, w: number, h: number, c: number) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: number) {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0);
    const sy = y0 < y1 ? 1 : -1;
    let e = dx + dy;
    for (;;) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * e;
      if (e2 >= dy) {
        e += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        e += dx;
        y0 += sy;
      }
    }
  }
  map(x: number, y: number, rows: string[], cm: Record<string, number>) {
    rows.forEach((r, j) => {
      for (let i = 0; i < r.length; i++) {
        const ch = r[i];
        if (ch !== "." && ch !== " ") this.set(x + i, y + j, cm[ch]);
      }
    });
  }
  blit(o: Buf, x: number, y: number, opts: { clipY?: number; rc?: number[] | null } = {}) {
    const { clipY = 1e9, rc = null } = opts;
    for (let j = 0; j < o.h; j++)
      for (let i = 0; i < o.w; i++) {
        const c = o.d[j * o.w + i];
        if (c === EMPTY || y + j >= clipY) continue;
        this.set(x + i, y + j, rc ? rc[c] : c);
      }
  }
}

export function rotateBuf(b: Buf): Buf {
  const o = new Buf(b.h, b.w);
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      const c = b.d[y * b.w + x];
      if (c !== EMPTY) o.d[x * o.w + y] = c;
    }
  return o;
}

/** The same buffer upside down, so a piece drawn pommel-first stands tip up. */
export function flipYBuf(b: Buf): Buf {
  const o = new Buf(b.w, b.h);
  for (let y = 0; y < b.h; y++) o.d.set(b.d.subarray(y * b.w, (y + 1) * b.w), (b.h - 1 - y) * b.w);
  return o;
}

/** RGBA bytes for a buffer, for a canvas ImageData. */
export function toRgba(b: Buf): Uint8ClampedArray {
  const out = new Uint8ClampedArray(b.w * b.h * 4);
  for (let i = 0; i < b.d.length; i++) {
    const c = b.d[i];
    if (c === EMPTY) continue;
    const r = RGB[c];
    out[i * 4] = r[0];
    out[i * 4 + 1] = r[1];
    out[i * 4 + 2] = r[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Paints a buffer into a canvas at one pixel per cell; CSS scales it with crisp edges. */
export function paintBuf(cv: HTMLCanvasElement, b: Buf) {
  cv.width = b.w;
  cv.height = b.h;
  cv.style.setProperty("--w", String(b.w));
  cv.style.setProperty("--h", String(b.h));
  cv.classList.add("px");
  const g = cv.getContext("2d");
  if (!g) return;
  const im = g.createImageData(b.w, b.h);
  im.data.set(toRgba(b));
  g.putImageData(im, 0, 0);
}
