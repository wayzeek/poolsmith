import { Buf, C, paintBuf, rotateBuf } from "./buf.ts";
import { pieceBuf, type PieceRules } from "./pieces.ts";
import { smithSprite } from "./stage.ts";

/**
 * One continuous pixel scene for "How it works", in the smithy's palette and pixel scale, on a single ground line:
 * the smith finishing a blade with its hallmark struck, the pool the blade hangs over with fee coins dropping in, and a
 * balance scale with the smith's purse. Ahead tips the scale towards your money and hops one coin into the purse; Behind
 * tips it the other way and nothing moves to the purse. The fee drops are the only ambient motion.
 */
export const SCENE_W = 356;
export const SCENE_H = 74;
const GY = SCENE_H - 2;
const BLADE: PieceRules = { seed: "how-it-works-blade", widthPct: 2, floorPct: 10 };

const { STEEL, BONE, IRON, WOOD, WOOD_DARK: WOD, STONE: STN, STONE_LIGHT: STL, STONE_DARK: STD, WATER } = C;
const INK = 0;
const GREY = 3;
const ACCENT = 6;
const PALE = 8;
/** The waterline of the trough: a falling coin lands here. */
const SURFACE = GY - 12;

/** A coin 6 pixels across: ETH is ink with a grey mark, USDC is blue with a paper mark. */
function coin(b: Buf, x: number, y: number, kind: "eth" | "usdc") {
  const body = kind === "eth" ? INK : C.USDC;
  b.rect(x + 1, y, 4, 1, body);
  b.rect(x, y + 1, 6, 4, body);
  b.rect(x + 1, y + 5, 4, 1, body);
  if (kind === "eth") {
    b.rect(x + 2, y + 2, 2, 1, GREY);
    b.rect(x + 2, y + 3, 2, 1, 4);
  } else {
    b.rect(x + 2, y + 2, 2, 2, 5);
  }
}

/** A flat coin seen from the side, 8 wide and 2 tall, for the stacks on the scale's pans. */
function disc(b: Buf, x: number, y: number, colour: number) {
  b.rect(x + 1, y, 6, 1, colour);
  b.rect(x, y + 1, 8, 1, colour === ACCENT ? 7 : 1);
}

type Drop = { x: number; y: number; ripple: number };

export class HowScene {
  b = new Buf(SCENE_W, SCENE_H);
  cv: HTMLCanvasElement;
  reduced: boolean;
  ahead = true;
  /** -1 (right pan low) to 1 (left pan low), eased towards the target. */
  tilt = 1;
  drops: Drop[] = [];
  nextDrop = 0;
  hop: { t0: number } | null = null;
  inPurse = true;

  constructor(reduced: boolean) {
    this.reduced = reduced;
    this.cv = document.createElement("canvas");
    this.draw(0);
  }

  /** Ahead tips the scale to your money and, once it has tipped, hops a coin into the purse. Behind does neither. */
  setAhead(v: boolean) {
    if (v === this.ahead) return;
    this.ahead = v;
    this.hop = null;
    this.inPurse = false;
    if (this.reduced) {
      this.tilt = v ? 1 : -1;
      this.inPurse = v;
    }
    this.draw(performance.now());
  }

  tick(now: number) {
    const target = this.ahead ? 1 : -1;
    this.tilt += Math.max(-0.1, Math.min(0.1, target - this.tilt));
    if (this.ahead && !this.inPurse && !this.hop && Math.abs(this.tilt - 1) < 0.02) this.hop = { t0: now };
    if (this.hop && now - this.hop.t0 > 700) {
      this.hop = null;
      this.inPurse = true;
    }
    // fee coins: slow and irregular
    if (now >= this.nextDrop) {
      if (this.drops.length < 3) this.drops.push({ x: 152 + Math.floor(Math.random() * 74), y: 0, ripple: 0 });
      this.nextDrop = now + 800 + Math.random() * 1700;
    }
    for (const d of this.drops) {
      if (d.ripple > 0) d.ripple--;
      else if (d.y < SURFACE - 3) d.y += 1;
      else d.ripple = 4;
    }
    this.drops = this.drops.filter((d) => !(d.y >= SURFACE - 3 && d.ripple === 0));
    this.draw(now);
  }

  draw(now: number) {
    const b = this.b;
    b.d.fill(255);
    b.rect(0, GY, SCENE_W, 1, 4); // the ground, one hairline for the whole width

    // the smith finishing the blade on the anvil
    smithSprite(b, 30, GY, 0, 1);
    const ax = 62;
    const aw = 30;
    const y0 = GY - 22;
    b.rect(ax + 8, GY - 10, aw - 16, 10, WOOD);
    b.rect(ax + 8, GY - 10, aw - 16, 1, WOD);
    b.rect(ax, y0, aw, 3, STEEL);
    b.rect(ax, y0, aw, 1, BONE);
    b.rect(ax - 9, y0, 9, 1, STEEL);
    b.rect(ax - 6, y0 + 1, 6, 1, STEEL);
    b.rect(ax + 8, y0 + 3, 14, 5, IRON);
    b.rect(ax + 5, y0 + 8, 20, 4, IRON);
    const blade = rotateBuf(pieceBuf(BLADE, 4));
    b.blit(blade, ax + Math.round(aw / 2 - blade.w / 2), y0 - 9, {});

    // the pool, with the blade hanging over it from a hook
    b.rect(146, 6, 3, GY - 6, WOD);
    b.rect(146, 6, 50, 2, WOD);
    b.rect(194, 8, 1, 6, GREY);
    const hung = pieceBuf(BLADE, 4);
    b.blit(hung, 195 - Math.round(hung.w / 2), 14, {});
    b.rect(136, GY - 10, 100, 10, STN);
    b.rect(136, GY - 10, 100, 1, STL);
    b.rect(138, GY - 9, 96, 2, WATER);
    for (let x = 140; x < 234; x += 12) b.rect(x, GY - 6, 1, 6, STD);
    const row: ("eth" | "usdc")[] = ["eth", "usdc", "usdc", "eth", "usdc", "eth", "usdc", "usdc", "eth", "usdc"];
    row.forEach((k, i) => coin(b, 139 + i * 9, GY - 16 + (i % 3 === 1 ? -3 : 0), k));
    this.drops.forEach((d) => {
      if (d.ripple > 0) b.rect(d.x - 1, SURFACE + 1, 5, 1, PALE);
      else {
        b.rect(d.x, d.y, 3, 3, ACCENT);
        b.set(d.x + 1, d.y + 1, PALE);
      }
    });

    // the balance scale: your money on the left, what holding would have been on the right
    const px = 292;
    b.rect(px - 1, 24, 3, GY - 24, IRON);
    b.rect(px - 6, GY - 3, 13, 3, IRON);
    b.rect(px - 2, 21, 5, 3, STEEL);
    const lift = Math.round(this.tilt * 5);
    const lx = px - 30;
    const rx = px + 30;
    const ly = 26 + lift;
    const ry = 26 - lift;
    b.line(lx, ly, rx, ry, STEEL);
    b.line(lx, ly + 1, rx, ry + 1, IRON);
    const pan = (x: number, y: number, stack: number, colour: number) => {
      b.line(x - 9, y + 10, x, y, GREY);
      b.line(x + 9, y + 10, x, y, GREY);
      b.rect(x - 11, y + 10, 22, 2, STEEL);
      for (let i = 0; i < stack; i++) disc(b, x - 4, y + 8 - i * 2, colour);
    };
    pan(lx, ly, this.ahead && !this.inPurse ? 4 : 3, ACCENT);
    pan(rx, ry, this.ahead ? 3 : 4, GREY);

    // the smith's purse: it only ever gains a coin when you are ahead
    const pxp = 336;
    b.rect(pxp, GY - 10, 12, 10, INK);
    b.rect(pxp + 2, GY - 12, 8, 3, INK);
    b.rect(pxp + 2, GY - 12, 8, 1, GREY);
    b.rect(pxp + 4, GY - 11, 4, 2, 2);
    if (this.inPurse && this.ahead) coin(b, pxp + 3, GY - 17, "usdc");
    if (this.hop) {
      const t = Math.min(1, (now - this.hop.t0) / 700);
      const sx = lx - 3;
      const sy = ly + 0;
      const ex = pxp + 3;
      const ey = GY - 17;
      coin(b, Math.round(sx + (ex - sx) * t), Math.round(sy + (ey - sy) * t - Math.sin(t * Math.PI) * 18), "usdc");
    }
    paintBuf(this.cv, b);
  }
}
