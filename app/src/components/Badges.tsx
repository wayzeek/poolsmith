"use client";

import Link from "next/link";
import { BADGES, badgeInfo, type BadgeId } from "@/lib/badges";

/* Emblems drawn on a 10 by 10 pixel grid in the same hand and palette as the anvil and the smith: ink, one grey, one blue. */
const GRID: Record<BadgeId, string[]> = {
  original: ["..........", "...####...", "..#....#..", ".#..BB..#.", ".#.BBBB.#.", ".#.BBBB.#.", ".#..BB..#.", "..#....#..", "...####...", ".........."],
  "first-strike": ["B.....B...", "..B.......", ".####.....", ".####.....", "..#.......", "..#.......", "..#.......", ".gggggggg.", ".#########", ".........."],
  "beat-holding": ["....BB....", "...BBBB...", "..BBBBBB..", "....##....", "....##....", "....##....", "....##....", "##########", "..........", ".........."],
  royalty: ["...####...", ".##gggg##.", ".#gg##gg#.", "#gg#BB#gg#", "#gg#BB#gg#", ".#gg##gg#.", ".##gggg##.", "...####...", "..........", ".........."],
  "three-weeks": ["..........", "......##B.", "......##B.", "...##.##B.", "...##.##B.", ".#.##.##B.", ".#.##.##B.", "##########", "..........", ".........."],
};
const COLOUR: Record<string, string> = { "#": "#0b0c10", g: "#8b8d99", B: "#2338d9" };

/**
 * One badge as a pixel emblem. Earned ones are crisp; unearned ones are a faint silhouette. The name and rule are in the
 * tooltip, and wherever there is room they sit beside it in plain text. Never a capsule or chip.
 */
export function Emblem({ id, earned = true, size = 20, named = false }: { id: BadgeId; earned?: boolean; size?: number; named?: boolean }) {
  const info = badgeInfo(id);
  const rows = GRID[id];
  return (
    <svg className="emblem" width={size} height={size} viewBox="0 0 10 10" shapeRendering="crispEdges" role={named ? undefined : "img"} aria-hidden={named ? true : undefined} aria-label={named ? undefined : `${info.name}${earned ? "" : " (not earned)"}`} tabIndex={named ? undefined : 0} opacity={earned ? 1 : 0.2} style={{ flex: "none" }}>
      <title>{`${info.name}: ${info.rule}`}</title>
      {rows.flatMap((row, y) => [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={earned ? COLOUR[c] : "#0b0c10"} />)))}
    </svg>
  );
}

/** A row of earned emblems with only a tooltip, for table rows. */
export function BadgeRow({ ids, size = 20 }: { ids: BadgeId[]; size?: number }) {
  if (ids.length === 0) return null;
  return (
    <span className="badges">
      {ids.map((id) => (
        <Emblem key={id} id={id} size={size} />
      ))}
    </span>
  );
}

/** Earned emblems each with its name beside it, for the strategy page. */
export function BadgeList({ ids }: { ids: BadgeId[] }) {
  return (
    <span className="badges named">
      {ids.map((id) => (
        <span key={id} className="badge">
          <Emblem id={id} size={20} named />
          {badgeInfo(id).name}
        </span>
      ))}
    </span>
  );
}

/** The achievements shelf: every badge, earned ones crisp, the rest faint with how to earn them. */
export function BadgeShelf({ earned, sources }: { earned: BadgeId[]; sources?: Map<BadgeId, readonly { id: number }[]> }) {
  return (
    <div className="shelf">
      {BADGES.map((b) => {
        const has = earned.includes(b.id);
        return (
          <div key={b.id} className="shelfitem">
            <Emblem id={b.id} earned={has} size={40} />
            <div>
              <div>{b.name}</div>
              <div className="note">{has ? b.rule : `To earn: ${b.rule}`}</div>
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
