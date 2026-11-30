import { Buf, C, paintBuf, rotateBuf } from "./buf.ts";
import { heatMap, pieceBuf, type PieceRules } from "./pieces.ts";

const { STONE_DARK: STD, STONE: STN, STONE_LIGHT: STL, STEEL, BONE, IRON, WOOD, WOOD_DARK: WOD, EMBER: EMB, FIRE, FLAME, HOT, SKIN, WATER } = C;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export type StageKind = "home" | "phone" | "bench" | "rack";

type Layout = {
  W: number;
  H: number;
  gy: number;
  forge?: { x: number; w: number; bed: number };
  smith?: number;
  anvil?: { x: number; w: number };
  barrel?: number;
  fl?: number;
};

const LAYOUTS: Record<StageKind, Layout> = {
  home: { W: 138, H: 82, gy: 80, forge: { x: 2, w: 44, bed: 24 }, smith: 62, anvil: { x: 80, w: 30 }, barrel: 116, fl: 24 },
  // The home scene cut down for a phone: the same forge, smith, anvil and barrel, with a lower hearth and chimney.
  phone: { W: 138, H: 54, gy: 52, forge: { x: 2, w: 40, bed: 14 }, smith: 58, anvil: { x: 78, w: 30 }, barrel: 116, fl: 14 },
  bench: { W: 124, H: 80, gy: 78, forge: { x: 2, w: 34, bed: 22 }, smith: 54, anvil: { x: 68, w: 28 }, barrel: 102, fl: 20 },
  rack: { W: 100, H: 50, gy: 48 },
};

const JIT = [0, 1, 2, 3].map((f) => Array.from({ length: 48 }, (_, i) => Math.round(Math.sin(i * 1.7 + f * 2.1) * 1.4 + Math.sin(i * 0.6 + f * 1.3) * 1.1)));

/** The smith, drawn from the ground line up. `pose` 0 rests, 1 lifts the hammer, 2 strikes. */
export function smithSprite(b: Buf, sx: number, gy: number, pose: number, apron: number) {
  b.rect(sx - 4, gy - 11, 4, 8, 0);
  b.rect(sx + 1, gy - 11, 4, 8, 0);
  b.rect(sx - 5, gy - 3, 5, 3, 0);
  b.rect(sx + 1, gy - 3, 5, 3, 0);
  b.rect(sx - 5, gy - 25, 11, 14, 3);
  b.rect(sx - 2, gy - 21, 8, 10, 2);
  b.rect(sx - 2, gy - 21, 8, 1, 0);
  b.rect(sx - 3, gy - 25, 1, 5, 0);
  b.rect(sx + 3, gy - 25, 1, 5, 0);
  b.rect(sx - 3, gy - 34, 8, 9, SKIN);
  b.rect(sx - 4, gy - 35, 9, 3, 0);
  b.rect(sx - 4, gy - 35, 2, 10, 0);
  b.rect(sx + 1, gy - 29, 4, 3, 0);
  b.set(sx + 3, gy - 31, 0);
  if (apron >= 1) {
    b.rect(sx - 4, gy - 38, 9, 4, 2);
    b.rect(sx - 4, gy - 35, 11, 1, 0);
  }
  b.rect(sx - 6, gy - 22, 2, 8, SKIN);
  let hx: number, hy: number, ex: number, ey: number, hh: number[];
  if (pose === 0) {
    hx = sx + 7;
    hy = gy - 14;
    ex = sx + 7;
    ey = gy - 5;
    hh = [sx + 5, gy - 6, 6, 4];
  } else if (pose === 1) {
    hx = sx + 8;
    hy = gy - 28;
    ex = sx + 11;
    ey = gy - 42;
    hh = [sx + 8, gy - 45, 7, 5];
  } else {
    hx = sx + 12;
    hy = gy - 22;
    ex = sx + 19;
    ey = gy - 23;
    hh = [sx + 16, gy - 30, 6, 7];
  }
  b.line(sx + 4, gy - 23, hx - 1, hy, SKIN);
  b.line(sx + 5, gy - 23, hx, hy, SKIN);
  b.line(sx + 4, gy - 22, hx - 1, hy + 1, SKIN);
  b.line(sx + 5, gy - 22, hx, hy + 1, SKIN);
  b.rect(hx - 1, hy - 1, 3, 3, SKIN);
  b.line(hx, hy, ex, ey, WOOD);
  b.line(hx + 1, hy, ex + 1, ey, WOD);
  b.rect(hh[0], hh[1], hh[2], hh[3], 1);
  b.rect(hh[0], hh[1], hh[2], 1, 4);
}

type Spark = { x: number; y: number; vx: number; vy: number; life: number };
type Steam = { x: number; y: number; life: number };

/**
 * A living scene: forge, smith, anvil and quench barrel, with an optional piece on the anvil. It is driven from
 * outside (`hit`, `hammering`, `finish`, `stale`) and drawn into its own canvas.
 */
export class Stage {
  kind: StageKind;
  L: Layout;
  cv: HTMLCanvasElement;
  b: Buf;
  reduced: boolean;
  fr = 0;
  f = 1;
  sp: Spark[] = [];
  st: Steam[] = [];
  heat = 0;
  anim: { t0: number; cb?: () => void; fired: boolean } | null = null;
  queued: (() => void) | undefined;
  q: { t0: number; done?: boolean } | null = null;
  piece: PieceRules | null = null;
  pieceSeed = "";
  stamped = 0;
  hammering = false;
  stale = false;
  lastCycle = -1;
  finishId: string | null = null;
  stampT0 = 0;

  constructor(kind: StageKind, reduced: boolean) {
    this.kind = kind;
    this.L = LAYOUTS[kind];
    this.reduced = reduced;
    // No canvas on the server: a share image only reads the buffer (see `stageFrame`).
    this.cv = (typeof document === "undefined" ? null : document.createElement("canvas")) as HTMLCanvasElement;
    this.b = new Buf(this.L.W, this.L.H);
    this.draw(performance.now());
  }

  /** One hammer blow; `cb` runs at the moment of impact (used to swap the piece on the anvil). */
  hit(cb?: () => void) {
    if (this.reduced) {
      cb?.();
      this.draw(performance.now());
      return;
    }
    if (this.anim) {
      // A plain strike never replaces a queued piece swap, or the anvil would keep the old piece.
      if (cb || !this.queued) this.queued = cb;
      return;
    }
    this.anim = { t0: performance.now(), cb, fired: false };
  }

  /** Quench the piece in the barrel and strike its four marks. Does nothing if this id was already finished. */
  finish(id: string) {
    if (this.finishId === id) return;
    this.finishId = id;
    if (this.reduced) {
      this.stamped = 4;
      this.draw(performance.now());
      return;
    }
    this.stamped = 0;
    this.q = { t0: performance.now() };
  }

  private impact() {
    const L = this.L;
    const ax = L.anvil!.x + L.anvil!.w / 2;
    this.heat = 1;
    for (let i = 0; i < 9; i++) this.sp.push({ x: ax - 6 + Math.random() * 10, y: L.gy - 30, vx: (Math.random() - 0.3) * 3, vy: -1 - Math.random() * 2.5, life: 5 + Math.random() * 5 });
  }

  private poseAt(now: number): number {
    if (this.anim) {
      const t = now - this.anim.t0;
      if (t < 190) return 1;
      if (!this.anim.fired) {
        this.anim.fired = true;
        this.anim.cb?.();
        this.impact();
      }
      if (t < 330) return 2;
      if (t < 540) return 0;
      const nq = this.queued;
      this.anim = null;
      this.queued = undefined;
      if (nq) this.hit(nq);
      return 0;
    }
    if (this.hammering && !this.reduced) {
      const ph = now % 620;
      const cyc = Math.floor(now / 620);
      if (ph < 330) return 1;
      if (ph < 470) {
        if (cyc !== this.lastCycle) {
          this.lastCycle = cyc;
          this.impact();
        }
        return 2;
      }
    }
    return 0;
  }

  tick(now: number) {
    const tg = this.stale ? 0 : 1;
    this.f = this.reduced ? tg : this.f + clamp(tg - this.f, -0.12, 0.12);
    if (!this.reduced) this.fr = (this.fr + 1) % 4;
    if (this.heat > 0) this.heat = Math.max(0, this.heat - (this.q ? 0 : 0.045));
    this.sp = this.sp.filter((p) => p.life-- > 0);
    this.sp.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.45;
    });
    this.st = this.st.filter((p) => p.life-- > 0);
    this.st.forEach((p) => {
      p.y -= 1;
      p.x += (Math.random() - 0.5) * 1.6;
    });
    this.draw(now);
  }

  draw(now: number) {
    const L = this.L;
    const b = this.b;
    b.d.fill(255);
    const gy = L.gy;
    if (this.kind === "rack") {
      b.rect(0, gy, L.W, 1, 4);
      b.rect(4, 8, 46, 3, 2);
      b.rect(4, 8, 46, 1, 3);
      [10, 24, 38].forEach((x) => {
        b.rect(x, 11, 2, 4, 1);
        b.rect(x - 1, 15, 4, 1, 1);
      });
      smithSprite(b, 76, gy, 0, 1);
      if (this.cv) paintBuf(this.cv, b);
      return;
    }
    const forge = L.forge!;
    const fl = L.fl!;
    b.rect(0, gy, L.W, 1, 4);
    const bt = gy - forge.bed;
    const fx = forge.x;
    const fw = forge.w;
    const fcx = fx + fw / 2;
    const slabY = bt - fl - 9;
    b.rect(fx, bt, fw, forge.bed, STN);
    b.rect(fx, bt, fw, 1, STL);
    for (let y = bt + 6; y < gy; y += 6) b.rect(fx, y, fw, 1, STD);
    for (let y = bt + 6, r = 0; y < gy; y += 6, r++) for (let x = fx + (r % 2 ? 3 : 7); x < fx + fw; x += 12) b.rect(x, y - 5, 1, 5, STD);
    b.rect(fx + 2, bt - 2, fw - 4, 2, EMB);
    b.rect(fx, slabY, 4, bt - slabY, STN);
    b.rect(fx + fw - 4, slabY, 4, bt - slabY, STN);
    for (let y = slabY + 4; y < bt; y += 6) {
      b.rect(fx, y, 4, 1, STD);
      b.rect(fx + fw - 4, y, 4, 1, STD);
    }
    b.rect(fx - 2, slabY - 5, fw + 4, 5, STN);
    b.rect(fx - 2, slabY - 5, fw + 4, 1, STL);
    const cw = Math.max(14, fw * 0.26) | 0;
    b.rect(fcx - cw / 2, 0, cw, slabY - 5, STN);
    for (let y = 3; y < slabY - 5; y += 6) b.rect(fcx - cw / 2, y, cw, 1, STD);
    // the fire burns in the accent ramp, and dims when the price source is out of date
    const f = this.f;
    const fw2 = fw - 12;
    const c = fw2 / 2;
    for (let i = 0; i < fw2; i++) {
      const prof = 0.4 + 0.6 * (1 - Math.abs(i - c + 0.5) / c);
      const hgt = Math.round(fl * prof * Math.min(1, f) + JIT[this.fr][i] * Math.min(1, f));
      for (let k = 0; k < hgt; k++) {
        const v = k / Math.max(1, hgt) + (Math.abs(i - c) / c) * 0.55;
        b.set(fx + 6 + i, bt - 3 - k, v < 0.22 ? HOT : v < 0.5 ? FLAME : v < 0.8 ? FIRE : EMB);
      }
    }
    for (let i = 0; i < fw2; i += 3) {
      const lit = (i * 7 + this.fr * 5) % 11 < 2 + 4 * f;
      b.set(fx + 6 + i, bt - 3, lit ? FIRE : EMB);
    }
    const bar = L.barrel!;
    b.rect(bar, gy - 22, 20, 22, WOOD);
    for (let x = bar + 3; x < bar + 20; x += 4) b.rect(x, gy - 22, 1, 22, WOD);
    b.rect(bar, gy - 17, 20, 2, 1);
    b.rect(bar, gy - 6, 20, 2, 1);
    b.rect(bar, gy - 24, 20, 2, WOD);
    b.rect(bar + 2, gy - 23, 16, 2, WATER);
    const ax = L.anvil!.x;
    const aw = L.anvil!.w;
    const y0 = gy - 22;
    b.rect(ax + 8, gy - 10, aw - 16, 10, WOOD);
    b.rect(ax + 8, gy - 10, aw - 16, 1, WOD);
    b.rect(ax + 8, gy - 4, aw - 16, 1, WOD);
    b.rect(ax, y0, aw, 3, STEEL);
    b.rect(ax, y0, aw, 1, BONE);
    b.rect(ax - 9, y0, 9, 1, STEEL);
    b.rect(ax - 6, y0 + 1, 6, 1, STEEL);
    b.rect(ax - 3, y0 + 2, 3, 1, STEEL);
    b.rect(ax - 9, y0, 3, 1, BONE);
    b.rect(ax + Math.round(aw * 0.28), y0 + 3, Math.round(aw * 0.44), 5, IRON);
    b.rect(ax + Math.round(aw * 0.18), y0 + 8, Math.round(aw * 0.64), 4, IRON);
    b.rect(ax + Math.round(aw * 0.18), y0 + 8, Math.round(aw * 0.64), 1, STEEL);
    this.drawPiece(b, now, ax + aw / 2, y0);
    smithSprite(b, L.smith!, gy, this.poseAt(now), 1);
    this.sp.forEach((p) => b.set(p.x, p.y, p.life > 5 ? HOT : p.life > 3 ? FLAME : FIRE));
    this.st.forEach((p) => {
      const c2 = p.life > 8 ? 3 : 4;
      b.set(p.x, p.y, c2);
      if (p.life > 6) {
        b.set(p.x + 1, p.y, c2);
        b.set(p.x, p.y + 1, c2);
        b.set(p.x + 1, p.y + 1, c2);
      }
    });
    if (this.cv) paintBuf(this.cv, b);
  }

  private drawPiece(b: Buf, now: number, cx: number, y0: number) {
    const r = this.piece;
    if (!r) return;
    const L = this.L;
    const stampN = this.finishId ? this.stamped : 0;
    const up = pieceBuf(r, stampN);
    const hor = rotateBuf(up);
    const q = this.q;
    if (!q) {
      b.blit(hor, Math.round(cx - hor.w / 2), y0 - 9, { rc: heatMap(this.finishId ? 0 : Math.max(this.heat, this.kind === "home" || this.kind === "phone" ? 0.45 : 0.25)) });
      return;
    }
    const t = now - q.t0;
    const bx = L.barrel! + 10;
    const waterY = L.gy - 23;
    const up0 = pieceBuf(r, 0);
    const hor0 = rotateBuf(up0);
    if (t < 450) {
      this.heat = 1;
      b.blit(hor0, Math.round(cx - hor0.w / 2), y0 - 9 - Math.round((6 * t) / 450), { rc: heatMap(1) });
    } else if (t < 950) {
      const k = (t - 450) / 500;
      const x = cx + (bx - cx) * k;
      const y = y0 - 15 + (waterY - 34 - (y0 - 15)) * k;
      b.blit(hor0, Math.round(x - hor0.w / 2), Math.round(y), { rc: heatMap(1) });
    } else if (t < 2600) {
      const hot = t < 1150 ? 1 : Math.max(0, 1 - (t - 1150) / 1300);
      const k = clamp((t - 1150) / 900, 0, 1);
      if (t >= 1150 && this.st.length < 14 && t < 2200) for (let i = 0; i < 2; i++) this.st.push({ x: bx - 6 + Math.random() * 12, y: waterY - 1, life: 10 + Math.random() * 8 });
      this.heat = hot;
      b.blit(up0, Math.round(bx - up0.w / 2), Math.round(waterY - 10 - up0.h + k * (up0.h - 2)), { clipY: waterY + 1, rc: heatMap(hot) });
    } else {
      if (!this.stampT0) {
        this.stampT0 = now;
        this.heat = 0;
        this.st = [];
      }
      const n = Math.min(4, Math.floor((now - this.stampT0) / 320) + 1);
      this.stamped = n;
      if (n >= 4 && !q.done) {
        q.done = true;
        this.q = null;
        this.stamped = 4;
      }
      const h1 = rotateBuf(pieceBuf(r, n));
      b.blit(h1, Math.round(cx - h1.w / 2), y0 - 9, {});
      if (now - this.stampT0 < n * 320 && (now - this.stampT0) % 320 < 120) this.impact();
    }
  }
}

/** The tiny hammering smith used in the pending toast; `frame` is 0 or 1. */
/** One still frame of a stage, with an optional piece on the anvil: the forge for share images, drawn without a canvas. */
export function stageFrame(kind: StageKind, piece: PieceRules | null): Buf {
  const st = new Stage(kind, true);
  st.piece = piece;
  st.draw(1000);
  return st.b;
}

export function miniSmith(frame: number): Buf {
  const b = new Buf(18, 16);
  b.rect(0, 15, 18, 1, 4);
  b.rect(10, 11, 7, 2, 1);
  b.rect(11, 13, 5, 2, 1);
  b.rect(9, 11, 1, 1, 4);
  b.rect(2, 4, 4, 4, SKIN);
  b.rect(2, 3, 4, 2, 0);
  b.rect(2, 8, 4, 5, 2);
  b.rect(2, 13, 2, 2, 0);
  b.rect(4, 13, 2, 2, 0);
  if (frame === 0) {
    b.line(6, 9, 9, 5, SKIN);
    b.line(9, 5, 10, 2, 3);
    b.rect(9, 0, 4, 3, 1);
  } else {
    b.line(6, 9, 9, 9, SKIN);
    b.line(9, 9, 11, 10, 3);
    b.rect(10, 9, 4, 3, 1);
    b.set(14, 8, 9);
    b.set(15, 7, 8);
    b.set(15, 10, 8);
  }
  return b;
}
