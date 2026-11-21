"use client";

import Link from "next/link";
import { BADGES, badgeInfo, type BadgeId } from "@/lib/badges";
import { Tip } from "./Tip";
import { PALETTE } from "@/lib/art/buf";

/* Emblems drawn on a 16 by 16 pixel grid in the same hand and palette as the anvil and the smith: ink, one grey, one accent,
   and paper (w) where a shape is knocked out. Each one draws what its name says. */
const GRID: Record<BadgeId, string[]> = {
  original: [
    "................",
    "............B...",
    "............B...",
    "..........BBBBB.",
    "....B.......B...",
    "...BBB......B...",
    "....B...........",
    "................",
    "................",
    "....########....",
    "...#wwww#####...",
    "..############..",
    ".##############.",
    ".##############.",
    "................",
    "................",
  ],
  "first-strike": [
    "...........##...",
    "..........##....",
    ".........##.....",
    "......######....",
    "......######....",
    "......######....",
    "................",
    "..B..........B..",
    "...B..B..B..B...",
    "................",
    "...#############",
    ".###############",
    "....############",
    "......#######...",
    "......#######...",
    "....###########.",
  ],
  "beat-holding": [
    "................",
    ".......##.......",
    ".......##.......",
    "..##...##.......",
    "..#######.......",
    ".#.#########....",
    ".#.#...#######..",
    "#...#..##...##..",
    "#...#..##...#.#.",
    "ggggg..##...#.#.",
    ".ggg...##..#...#",
    ".......##..#...#",
    ".......##..#####",
    ".......##...###.",
    "....########....",
    "................",
  ],
  royalty: [
    "................",
    "................",
    ".B.....BB.....B.",
    ".#.....##.....#.",
    ".##...####...##.",
    ".##..######..##.",
    ".###.######.###.",
    ".##############.",
    ".##############.",
    ".##B###BB###B##.",
    ".##############.",
    ".##############.",
    "................",
    ".gggggggggggggg.",
    "................",
    "................",
  ],
  "three-weeks": [
    "................",
    "................",
    "................",
    ".##############.",
    ".#............#.",
    ".#.##########.#.",
    ".#..##.##.##..#.",
    ".#..##.##.##..#.",
    ".#..##.##.##..#.",
    ".#..##.##.##..#.",
    ".#..##.##.##..#.",
    ".#.##########.#.",
    ".#............#.",
    ".##############.",
    "................",
    "................",
  ],
};
const COLOUR: Record<string, string> = { "#": PALETTE[0], g: PALETTE[3], B: PALETTE[6], w: PALETTE[5] };

/** Whole-pixel sizes of the 16 by 16 grid: 16px in table rows, 32px beside a name, 48px on a shelf. */
export type EmblemSize = 16 | 32 | 48;

/**
 * One badge as a pixel emblem. Earned ones are crisp; unearned ones are a faint silhouette. The name and rule appear on
 * hover or focus, so the emblem needs no caption. Never a capsule or chip.
 */
export function Emblem({ id, earned = true, size = 16, tip = true, focusable = false }: { id: BadgeId; earned?: boolean; size?: EmblemSize; tip?: boolean; focusable?: boolean }) {
  const info = badgeInfo(id);
  const art = (
    <svg className="emblem" width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" role="img" aria-label={`${info.name}${earned ? "" : " (not earned)"}`} opacity={earned ? 1 : 0.2} style={{ flex: "none" }}>
      {GRID[id].flatMap((row, y) => [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={earned || c === "w" ? COLOUR[c] : COLOUR["#"]} />)))}
    </svg>
  );
  if (!tip) return art;
  return <Tip text={earned ? info.rule : `To earn: ${info.rule}`} focusable={focusable}>{art}</Tip>;
}

/** A row of earned emblems, each explained on hover, for table rows. */
export function BadgeRow({ ids, size = 16 }: { ids: BadgeId[]; size?: EmblemSize }) {
  if (ids.length === 0) return null;
  return (
    <span className="badges">
      {ids.map((id) => (
        <Emblem key={id} id={id} size={size} />
      ))}
    </span>
  );
}

/** Earned emblems each with its name beside it, for the strategy page. The rule is on hover. */
export function BadgeList({ ids }: { ids: BadgeId[] }) {
  return (
    <span className="badges named">
      {ids.map((id) => (
        <Tip key={id} text={badgeInfo(id).rule} focusable>
          <span className="badge">
            <Emblem id={id} size={16} tip={false} />
            {badgeInfo(id).name}
          </span>
        </Tip>
      ))}
    </span>
  );
}

/** The achievements shelf: every badge, earned ones crisp, the rest faint. How to earn each is on hover. */
export function BadgeShelf({ earned, sources }: { earned: BadgeId[]; sources?: Map<BadgeId, readonly { id: number }[]> }) {
  return (
    <div className="shelf">
      {BADGES.map((b) => {
        const has = earned.includes(b.id);
        return (
          <div key={b.id} className="shelfitem">
            <Emblem id={b.id} earned={has} size={48} focusable />
            <div>
              <div className={has ? undefined : "muted"}>{b.name}</div>
              {has && sources?.get(b.id)?.length ? (
                <div className="note">
                  Earned by{" "}
                  {sources.get(b.id)!.slice(0, 3).map((s, i) => (
                    <span key={s.id}>
                      {i ? ", " : ""}
                      <Link className="link" href={`/strategy/${s.id}`}>#{s.id}</Link>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
