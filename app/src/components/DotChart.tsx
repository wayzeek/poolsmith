"use client";

import type { ReactNode } from "react";
import { usd as usdFmt } from "@/lib/copy";
import { bandModel, chartModel, lineCells, PITCH, placeLabels, spreadLabels } from "@/lib/dots";

const GREY = "#8b8d99"; // holding dots: #b9bac2 darkened for contrast

function Dots({ cells, r, fill, opacity }: { cells: { col: number; row: number }[]; r: number; fill: string; opacity: number }) {
  return (
    <g fill={fill} fillOpacity={opacity}>
      {cells.map((c, i) => (
        <circle key={i} cx={c.col * PITCH + PITCH / 2} cy={c.row * PITCH + PITCH / 2} r={r} />
      ))}
    </g>
  );
}

const usdp = (n: number) => usdFmt(n, 0);

export type ChartProps = {
  /** Value of the strategy and of simply holding, one per sample, in dollars. */
  strat: number[];
  hold: number[];
  putIn: number;
  name: string;
  width?: number;
  height?: number;
  labels?: boolean;
  ticks?: boolean;
  domain?: [number, number];
  /** Labels under the first and last dot, e.g. "9 Nov" and "16 Nov". */
  span?: [string, string];
};

/**
 * The result chart: the strategy in blue dots, holding in fainter grey dots, and what was put in as a faint flat
 * reference. With labels off it is a table sparkline.
 */
export function DotChart({ strat, hold, putIn, name, width = 628, height = 208, labels = true, ticks = true, domain, span }: ChartProps) {
  const m = chartModel({ hold, strat, putIn }, { width, height, labels, ticks, domain });
  const endHold = hold[hold.length - 1];
  const endStrat = strat[strat.length - 1];
  const items = labels
    ? spreadLabels([
        { y: m.putInRow * PITCH, name: "Put in", val: putIn, color: "var(--muted)" },
        { y: m.rowOf(endHold) * PITCH, name: "Holding", val: endHold, color: "var(--muted)" },
        { y: m.rowOf(endStrat) * PITCH, name: name, val: endStrat, color: "var(--accent)" },
      ])
    : [];
  return (
    <svg className="dots" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${name} ${usdp(endStrat)} against holding ${usdp(endHold)}, from ${usdp(putIn)} put in${span ? `, ${span[0]} to ${span[1]}` : ""}`}>
      {labels && <Dots cells={lineCells(Array(m.cols).fill(m.putInRow))} r={0.8} fill="var(--ink)" opacity={0.3} />}
      <Dots cells={lineCells(m.holdRows)} r={1.3} fill={GREY} opacity={1} />
      <Dots cells={lineCells(m.stratRows)} r={1.9} fill="var(--accent)" opacity={1} />
      {items.map((it) => (
        <g key={it.name}>
          <text x={m.labelX} y={it.y + 2} fontSize={13} fill="var(--muted)">{it.name}</text>
          <text className="nn" x={m.labelX} y={it.y + 20} fontSize={15} fill={it.color}>{usdp(it.val)}</text>
        </g>
      ))}
      {ticks && span && (
        <>
          <text x={0} y={height - 4} fontSize={13} fill="var(--muted)">{span[0]}</text>
          <text x={m.cols * PITCH} y={height - 4} fontSize={13} fill="var(--muted)" textAnchor="end">{span[1]}</text>
        </>
      )}
    </svg>
  );
}

/** The sparkline in a table row: no labels, a shared vertical scale. */
export function Spark(props: Pick<ChartProps, "strat" | "hold" | "putIn" | "domain" | "name">) {
  return <DotChart {...props} width={168} height={48} labels={false} ticks={false} />;
}

/** The band diagram in the same dot language: price as a dot line, the band edges as dot rows, "ETH now" in blue. */
export function BandDiagram({ w, t, price, width = 480, halfWidth }: { w: number; t: number | null; price: number; width?: number; halfWidth?: number }) {
  if (!(w > 0)) return null;
  const H = 120;
  const m = bandModel(w, t, price, width, H);
  const edge = (row: number, r: number, op: number, step: number) => {
    const cells: { col: number; row: number }[] = [];
    for (let c = m.c1; c < m.cols; c += step) cells.push({ col: c, row });
    return <Dots cells={cells} r={r} fill="var(--ink)" opacity={op} />;
  };
  const ny = m.nowRow * PITCH + PITCH / 2;
  const nx = m.c1 * PITCH + PITCH / 2;
  const hiP = halfWidth ? price * Math.pow(1.0001, halfWidth) : price * (1 + w / 100);
  const loP = halfWidth ? price * Math.pow(1.0001, -halfWidth) : price * (1 - w / 100);
  return (
    <svg className="dots rangesvg" width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`Price band from ${usdp(loP)} to ${usdp(hiP)} around ETH at ${usdp(price)}`}>
      <Dots cells={lineCells(m.path)} r={1.6} fill="var(--ink)" opacity={0.85} />
      {edge(m.upperRow, 1.3, 0.7, 1)}
      {edge(m.lowerRow, 1.3, 0.7, 1)}
      {m.triggerRows.map((row) => (
        <g key={row}>{edge(row, 1, 0.3, 2)}</g>
      ))}
      <circle cx={nx} cy={ny} r={3.4} fill="var(--accent)" />
      <text className="nn" x={m.cols * PITCH} y={m.upperRow * PITCH - 6} fontSize={13} fill="var(--muted)" textAnchor="end">{usdp(hiP)}</text>
      <text className="nn" x={m.cols * PITCH} y={m.lowerRow * PITCH + 20} fontSize={13} fill="var(--muted)" textAnchor="end">{usdp(loP)}</text>
      <text x={nx + 12} y={ny + 4} fontSize={13} fill="var(--ink)" textAnchor="start">
        ETH now <tspan className="nn">{usdp(price)}</tspan>
      </text>
    </svg>
  );
}

export type BandSpan = { from: number; low: number; high: number };

/** A round step for about `n` price ticks across `range` dollars: 1, 2, 2.5 or 5 times a power of ten. */
function niceStep(range: number, n: number): number {
  const raw = range / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
}

/**
 * The band over the strategy's life on real axes: ETH's price as a dot line, the band as two dotted edges with light
 * dots between them, stepping where the band moved, each move marked in blue on the price line, and today's price as
 * the blue end dot. Prices on the left axis, dates along the bottom.
 */
export function BandHistory({ prices, bands, moves, start, end, today, width = 628, height = 220, fmtDay, endLabel = "Now" }: {
  /** Observed ETH prices, oldest first. */
  prices: { time: number; price: number }[];
  /** The band from each time on, oldest first. */
  bands: BandSpan[];
  /** Times the band moved. */
  moves: number[];
  start: number;
  end: number;
  today: number;
  width?: number;
  height?: number;
  fmtDay: (unix: number) => string;
  /** The last date label: "Now" for a live strategy, a date for a past example. */
  endLabel?: string;
}) {
  // A phone-width chart keeps its plot wide by tightening the axis and using short labels on the right.
  const narrow = width < 480;
  const axisW = narrow ? 50 : 64;
  const rightW = narrow ? 112 : 140;
  const bottomH = 28;
  const cols = Math.max(2, Math.floor((width - axisW - rightW) / PITCH));
  const topH = 10;
  const rows = Math.floor((height - bottomH - topH) / PITCH);
  const span = Math.max(1, end - start);
  const timeAt = (c: number) => start + (c / (cols - 1)) * span;
  const colAt = (t: number) => Math.max(0, Math.min(cols - 1, Math.round(((t - start) / span) * (cols - 1))));
  const pts = [...prices.filter((p) => p.time >= start && p.time <= end), { time: end, price: today }].sort((a, b) => a.time - b.time);
  const priceAt = (t: number) => {
    if (t <= pts[0].time) return pts[0].price;
    for (let i = 1; i < pts.length; i++)
      if (t <= pts[i].time) {
        const a = pts[i - 1];
        const b = pts[i];
        return a.price + ((t - a.time) / Math.max(1, b.time - a.time)) * (b.price - a.price);
      }
    return pts[pts.length - 1].price;
  };
  const bandAt = (t: number) => [...bands].reverse().find((b) => b.from <= t) ?? bands[0];
  const px = Array.from({ length: cols }, (_, c) => priceAt(timeAt(c)));
  const bs = Array.from({ length: cols }, (_, c) => bandAt(timeAt(c)));
  const all = [...px, ...bs.flatMap((b) => [b.low, b.high])];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const step = niceStep(hi - lo || 1, 3);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const rowOf = (v: number) => Math.max(0, Math.min(rows - 1, Math.round(((max - v) / (max - min || 1)) * (rows - 1))));
  const x = (c: number) => axisW + c * PITCH + PITCH / 2;
  const y = (r: number) => topH + r * PITCH + PITCH / 2;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(v);
  const grid = ticks.flatMap((v) => Array.from({ length: Math.ceil(cols / 3) }, (_, i) => <circle key={`g${v}-${i}`} cx={x(i * 3)} cy={y(rowOf(v))} r={0.6} fill="var(--ink)" fillOpacity={0.22} />));
  const shade: ReactNode[] = [];
  const edges: ReactNode[] = [];
  bs.forEach((b, c) => {
    const rh = rowOf(b.high);
    const rl = rowOf(b.low);
    for (let r = rh + 1; r < rl; r++) shade.push(<circle key={`s${c}-${r}`} cx={x(c)} cy={y(r)} r={0.7} fill="var(--ink)" fillOpacity={0.14} />);
    edges.push(<circle key={`h${c}`} cx={x(c)} cy={y(rh)} r={1.3} fill="var(--ink)" fillOpacity={0.75} />, <circle key={`l${c}`} cx={x(c)} cy={y(rl)} r={1.3} fill="var(--ink)" fillOpacity={0.75} />);
  });
  const line = lineCells(px.map(rowOf)).map((d, i) => <circle key={`p${i}`} cx={x(d.col)} cy={y(d.row)} r={1.6} fill="var(--ink)" />);
  const marks = moves.filter((t) => t >= start && t <= end).map((t) => {
    const c = colAt(t);
    return <circle key={`m${t}`} cx={x(c)} cy={y(rowOf(px[c]))} r={3} fill="var(--accent)" />;
  });
  const last = bs[cols - 1];
  const right = placeLabels(
    [
      { y: topH + rowOf(last.high) * PITCH, text: `${narrow ? "Top" : "Band top"} ${usdp(last.high)}`, color: "var(--muted)", k: "h" },
      { y: topH + rowOf(today) * PITCH, text: `ETH ${usdp(today)}`, color: "var(--accent)", k: "t" },
      { y: topH + rowOf(last.low) * PITCH, text: `${narrow ? "Bottom" : "Band bottom"} ${usdp(last.low)}`, color: "var(--muted)", k: "l" },
    ],
    16,
    8,
    height - bottomH,
  );
  const mid = start + span / 2;
  return (
    <svg className="dots" width="100%" viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width }} role="img" aria-label={`ETH price and the band from ${fmtDay(start)} to ${fmtDay(end)}; the band is now ${usdp(last.low)} to ${usdp(last.high)} with ETH at ${usdp(today)}`}>
      {grid}
      {ticks.map((v) => (
        <text key={`t${v}`} className="nn" x={axisW - 10} y={y(rowOf(v)) + 4} fontSize={12} fill="var(--muted)" textAnchor="end">{usdp(v)}</text>
      ))}
      {shade}
      {edges}
      {line}
      {marks}
      <circle cx={x(cols - 1)} cy={y(rowOf(today))} r={3.6} fill="var(--accent)" />
      {right.map((l) => (
        <text key={l.k} className="nn" x={x(cols - 1) + 10} y={l.y + 4} fontSize={12} fill={l.color}>{l.text}</text>
      ))}
      {[start, mid, end].map((t, i) => (
        <text key={`d${i}`} x={x(colAt(t))} y={height - 6} fontSize={12} fill="var(--muted)" textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>{i === 2 ? endLabel : fmtDay(t)}</text>
      ))}
    </svg>
  );
}
