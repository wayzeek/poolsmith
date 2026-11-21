const Q96 = 2n ** 96n;
const ONE_E6 = 1_000_000n;

/**
 * Whether the vault accepts a forge or a poke at this pool price: the same integer arithmetic as the contract's
 * `_insideBand`, (1 - fBuy) Q <= P <= Q / (1 - fSell), where P is the pool price from its sqrt price and Q the oracle
 * price, both Q96 prices of USDC raw units per wei. `fees` are the hook's current fees in millionths. A fee of one
 * hundred percent or more reverts in the contract, so it counts as outside here.
 */
export function insideBand(sqrtPriceX96: bigint, oraclePriceX96: bigint, fees: { sell: number; buy: number }): boolean {
  const sell = BigInt(fees.sell);
  const buy = BigInt(fees.buy);
  if (sell >= ONE_E6 || buy >= ONE_E6) return false;
  const pool = (sqrtPriceX96 * sqrtPriceX96) / Q96;
  const lower = (oraclePriceX96 * (ONE_E6 - buy)) / ONE_E6;
  const upper = (oraclePriceX96 * ONE_E6) / (ONE_E6 - sell);
  return pool >= lower && pool <= upper;
}
