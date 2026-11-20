/** Small deterministic string hash (two 32-bit halves), used to turn a hallmark or an address into art. */
export function hash53(str: string): [number, number] {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return [h1 >>> 0, h2 >>> 0];
}

/** Sixteen bytes derived from a seed, the same every time. */
export function seedBytes(seed: string): number[] {
  const a = hash53(seed);
  const b = hash53(seed + "~");
  const out: number[] = [];
  for (const v of [a[0], a[1], b[0], b[1]]) out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
  return out;
}
