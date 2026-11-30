import { formatUnits, parseEther, parseUnits } from "viem";

/**
 * A token amount typed by a person, as raw units, or null when it is not a plain decimal. Only digits and one decimal
 * separator are accepted, and a comma counts as the separator, so "1e3", "0x10" and "1,000" are all refused or read
 * as typed rather than guessed at. Never throws, so it is safe to call while rendering.
 */
function parseAmount(s: string, decimals: number): bigint | null {
  const t = s.trim().replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  try {
    return decimals === 18 ? parseEther(t) : parseUnits(t, decimals);
  } catch {
    return null;
  }
}

export const parseEth = (s: string) => parseAmount(s, 18);
export const parseUsdc = (s: string) => parseAmount(s, 6);

/**
 * Raw units as text for an amount field, cut to at most `maxFraction` decimals by rounding down, so a filled amount is
 * never more than the raw amount it came from (Max must not ask for more than the balance).
 */
export function inputAmount(raw: bigint, decimals: number, maxFraction = 6): string {
  const [whole, frac = ""] = formatUnits(raw, decimals).split(".");
  const cut = frac.slice(0, maxFraction).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}
