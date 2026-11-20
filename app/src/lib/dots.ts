/**
 * Halftone dot lines. One dot pitch everywhere: the result chart, the table sparklines and the band diagram. Only lines
 * are drawn, never filled areas. A chart is a model (grid rows per column) that the DotChart component renders.
 */
export const PITCH = 6;

/** Evenly spaced samples of a series, ends included. */
export function resample(series: number[], n: number): number[] {
  if (series.length === 0 || n <= 0) return [];
  if (series.length === 1 || n === 1) return Array(n).fill(series[0]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (series.length - 1);
    const lo = Math.floor(x);
    const hi = Math.min(series.length - 1, lo + 1);
    out.push(series[lo] + (series[hi] - series[lo]) * (x - lo));
  }
  return out;
}

export type PathEnds = { putIn: number; hold: number; have: number };

/**
 * Two straight lines from what was put in: one to what holding would be worth now, one to what the position is worth
 * now. Only the ends are data; the vault keeps no history of a position, so nothing between them is claimed.
 */
export function straightSeries(p: PathEnds, n: number): { hold: number[]; strat: number[] } {
  const at = (end: number) => Array.from({ length: n }, (_, i) => p.putIn + (end - p.putIn) * (n > 1 ? i / (n - 1) : 0));
  return { hold: at(p.hold), strat: at(p.have) };
}

export type ChartOptions = {
  width: number;
  height: number;
  labels: boolean;
  ticks: boolean;
  /** Fixed value range, so sparklines in one table share a scale. */
  domain?: [number, number];
};

export type ChartModel = {
  cols: number;
  rows: number;
  holdRows: number[];
  stratRows: number[];
  putInRow: number;
  /** Left edge of the labels, in px. */
  labelX: number;
  rowOf: (v: number) => number;
};

/** Money is shown to the cent, so differences below a cent are rounding, not movement. */
const cent = (v: number) => Math.round(v * 100) / 100;

export function chartModel(series: { hold: number[]; strat: number[]; putIn: number }, o: ChartOptions): ChartModel {
  const margin = o.labels ? (o.width < 420 ? 96 : 116) : 0;
  const cols = Math.max(2, Math.floor((o.width - margin) / PITCH));
  const rows = Math.max(2, Math.floor((o.height - (o.ticks ? 24 : 0)) / PITCH));
  const hold = resample(series.hold, cols).map(cent);
  const strat = resample(series.strat, cols).map(cent);
  const all = [...hold, ...strat, cent(series.putIn)];
  let lo = o.domain ? o.domain[0] : Math.min(...all);
  let hi = o.domain ? o.domain[1] : Math.max(...all);
  if (!o.domain) {
    const pad = (hi - lo) * 0.08 || 1;
    lo -= pad;
    hi += pad;
  }
  const rowOf = (v: number) => Math.max(0, Math.min(rows - 1, Math.round(((hi - v) / (hi - lo)) * (rows - 1))));
  return { cols, rows, holdRows: hold.map(rowOf), stratRows: strat.map(rowOf), putInRow: rowOf(cent(series.putIn)), labelX: cols * PITCH + 12, rowOf };
}

/** Grid cells of one dot line; vertical runs are filled so steep stretches stay continuous. */
export function lineCells(rows: number[], x0 = 0): { col: number; row: number }[] {
  const out: { col: number; row: number }[] = [];
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    const a = i ? Math.round((rows[i - 1] + rows[i]) / 2) : rows[i];
    const b = i < n - 1 ? Math.round((rows[i] + rows[i + 1]) / 2) : rows[i];
    const lo = Math.min(a, b, rows[i]);
    const hi = Math.max(a, b, rows[i]);
    for (let y = lo; y <= hi; y++) out.push({ col: x0 + i, row: y });
  }
  return out;
}

/** Label rows beside the lines: sorted by height and pushed apart so none overlap. */
export function spreadLabels<T extends { y: number }>(items: T[], gap = 36): T[] {
  const out = items.map((i) => ({ ...i })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < out.length; i++) if (out[i].y < out[i - 1].y + gap) out[i].y = out[i - 1].y + gap;
  return out;
}

/** Wiggle of the illustrative price path in the band diagram (decoration: it says "price moves inside the band"). */
const wiggle = (x: number) => Math.sin(5.2 * x) * 0.5 + Math.sin(11 * x + 1) * 0.3;

export type BandModel = {
  cols: number;
  rows: number;
  /** Grid row of the price path at each column up to the edge `c1`. */
  path: number[];
  c1: number;
  upperRow: number;
  lowerRow: number;
  triggerRows: number[];
  nowRow: number;
  lo: number;
  hi: number;
};

export function bandModel(w: number, t: number | null, price: number, width: number, height = 120): BandModel {
  const cols = Math.floor(width / PITCH);
  const rows = Math.floor(height / PITCH);
  const c1 = Math.floor(cols * 0.62);
  const span = Math.max(w, t ?? 0) * 1.6;
  const lo = price * (1 - span / 100);
  const hi = price * (1 + span / 100);
  const rowOf = (v: number) => Math.max(0, Math.min(rows - 1, Math.round(((hi - v) / (hi - lo)) * (rows - 1))));
  const amp = (0.5 * w) / 100;
  const path: number[] = [];
  for (let i = 0; i <= c1; i++) {
    const x = i / c1;
    path.push(rowOf(price * (1 + amp * (wiggle(x) - wiggle(1)))));
  }
  const triggerRows = t && Math.abs(t - w) > 1e-9 && t < span ? [rowOf(price * (1 + t / 100)), rowOf(price * (1 - t / 100))] : [];
  return { cols, rows, path, c1, upperRow: rowOf(price * (1 + w / 100)), lowerRow: rowOf(price * (1 - w / 100)), triggerRows, nowRow: rowOf(price), lo, hi };
}

/**
 * Places labels at their wanted heights without overlap and inside [min, max]: sorted, pushed down to keep `gap` between
 * them, then pushed back up from the bottom if the last one runs past `max`. An item may carry `h`, extra height below
 * its y (a two-line block), which the next label also clears. Items keep their other fields.
 *
 * Precondition: everything fits, that is `sum(gap + h) - gap <= max - min` (n labels need (n-1)*gap plus the extra
 * heights). If the chart is shorter than that, the top label rises above `min` rather than any two overlapping.
 */
export function placeLabels<T extends { y: number; h?: number }>(items: T[], gap: number, min: number, max: number): T[] {
  const h = (i: T) => i.h ?? 0;
  const out = items.map((i) => ({ ...i, y: Math.min(max - h(i), Math.max(min, i.y)) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < out.length; i++) if (out[i].y < out[i - 1].y + h(out[i - 1]) + gap) out[i].y = out[i - 1].y + h(out[i - 1]) + gap;
  const last = out[out.length - 1];
  if (last && last.y + h(last) > max) {
    last.y = max - h(last);
    for (let i = out.length - 2; i >= 0; i--) if (out[i].y > out[i + 1].y - h(out[i]) - gap) out[i].y = out[i + 1].y - h(out[i]) - gap;
  }
  return out;
}
