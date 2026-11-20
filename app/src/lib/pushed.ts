/**
 * Chainlink's ETH/USD feed on Unichain updates when the price moves 0.5%, so a fresh reading can lag the market by
 * that much. Beyond it, plus the pool's fee on the side the gap is on, an arbitrageur would already have traded,
 * so the pool price is more likely pushed than real.
 */
export const ORACLE_DEVIATION = 0.005;

export function looksPushed(poolPrice: number, oraclePrice: number, fees: { sell: number; buy: number } | null): boolean {
  if (!fees) return false;
  const lower = oraclePrice * (1 - ORACLE_DEVIATION) * (1 - fees.buy / 1e6);
  const upper = (oraclePrice * (1 + ORACLE_DEVIATION)) / (1 - fees.sell / 1e6);
  return poolPrice < lower || poolPrice > upper;
}
