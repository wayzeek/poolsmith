/**
 * Which pixel set a token icon uses at a size, so neither is ever drawn at a fractional scale: 24px and below use the
 * 10 by 10 set at exactly 20px (2x); above that the 16 by 16 set at a whole multiple, 32 or 48.
 */
export function tokenSet(size: number): { grid: 10 | 16; px: number } {
  if (size <= 24) return { grid: 10, px: 20 };
  return { grid: 16, px: Math.min(48, Math.max(32, Math.round(size / 16) * 16)) };
}
