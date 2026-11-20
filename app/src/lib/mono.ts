/**
 * Numbers are set in Plex Mono wherever they are data: table cells, stats, balances and summary values. Running prose
 * stays in Plex Sans. This splits a string into plain and numeric parts so a component can wrap the numeric ones.
 */
const NUM_RE = /(?<![\w.$])[±−+]?\$?\d+(?:,\d{3})*(?:\.\d+)?%?(?![\w])/g;

export type Piece = { text: string; num: boolean };

export function splitNumbers(s: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of s.matchAll(NUM_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: s.slice(last, at), num: false });
    out.push({ text: m[0], num: true });
    last = at + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), num: false });
  return out;
}
