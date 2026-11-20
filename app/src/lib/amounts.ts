import { parseEther, parseUnits } from "viem";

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
