import { PieceSprite } from "./art";
import { pieceBuf, pieceRulesFor } from "@/lib/art/pieces";
import type { StrategyView } from "@/lib/stats";

/** CSS pixels per art pixel for a piece lying in a table row: three device pixels on a 2x screen, so it stays crisp. */
const ROW_SCALE = 1.5;

/**
 * Width of the piece column for these strategies: the longest piece, so every name after it starts at the same x. A
 * piece's length comes from its band, so lengths differ and carry meaning.
 */
export function pieceSlot(views: StrategyView[]): number {
  // The piece is drawn tip up, so its height becomes its length once it is laid flat.
  const longest = Math.max(0, ...views.map((v) => pieceBuf(pieceRulesFor(v.hallmark, v.strategy.config), 4).h));
  return Math.ceil(longest * ROW_SCALE);
}

/** A strategy's piece lying flat at the start of its row, drawn from its rules. */
export function RowPiece({ view, slot }: { view: StrategyView; slot: number }) {
  return (
    <span className="rowpiece" style={{ width: slot }} aria-hidden="true">
      <PieceSprite piece={pieceRulesFor(view.hallmark, view.strategy.config)} />
    </span>
  );
}
