import Link from "next/link";
import { PieceSprite } from "./art";
import { pieceRulesFor } from "@/lib/art/pieces";
import { displayName, type StrategyView } from "@/lib/stats";

/** Strategies' pieces standing tip up on one rack, each linking to its strategy. Drawn from the rules, never stored. */
export function Armoury({ views, label }: { views: StrategyView[]; label: string }) {
  return (
    <section className="armoury" aria-label={label}>
      <ul>
        {views.map((v) => (
          <li key={v.id}>
            <Link href={`/strategy/${v.id}`} className="armpiece">
              <PieceSprite piece={pieceRulesFor(v.hallmark, v.strategy.config)} pose="up" />
              <span className="note">{displayName(v.name)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
