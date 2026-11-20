import type { Market } from "@/lib/hooks";
import { fmtSignedPct } from "@/lib/format";

/** Explains why a deposit or withdrawal is held back while the pool price looks pushed. */
export function PushedNotice({ market }: { market: Market | null | undefined }) {
  if (!market?.poolLooksPushed || market.poolGap === null) return null;
  return (
    <p className="notice warn" role="alert">
      The pool price is {fmtSignedPct(market.poolGap * 100)} away from the oracle price, more than the oracle can lag
      (0.5%) plus the pool&apos;s fee. Someone may be pushing it, and a deposit or withdrawal now would go through at
      that pushed mix of ETH and USDC. Wait a few blocks for arbitrage to bring it back.
    </p>
  );
}
