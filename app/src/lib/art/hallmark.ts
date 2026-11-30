import { hallmarkMarks } from "./pieces.ts";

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
export function hallmarkPixels(seed: string): [number, number][] {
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

