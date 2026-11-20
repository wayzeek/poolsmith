"use client";

import { usd as usdFmt } from "@/lib/copy";
import { bandModel, chartModel, lineCells, PITCH, placeLabels, resample, spreadLabels } from "@/lib/dots";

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

/**
 * The band on last week's price, on one scale: the replayed hourly path, scaled to end exactly at today's price, with the
 * band as two dotted lines across the whole width and light dots between them. A picture, not a control.
 */
export function BandPicture({ prices, today, halfWidth, width = 520, height = 150 }: { prices: number[]; today: number; halfWidth: number; width?: number; height?: number }) {
  // Room for the widest right-hand label, "Today $2,376" in 12px mono, plus its offset.
  const margin = 128;
  const cols = Math.floor((width - margin) / PITCH);
  const rows = Math.floor(height / PITCH);
  const end = prices[prices.length - 1];
  const scaled = end > 0 ? prices.map((p) => (p * today) / end) : prices;
  const px = resample(scaled, cols);
  const lowP = today * Math.pow(1.0001, -halfWidth);
  const highP = today * Math.pow(1.0001, halfWidth);
  const all = [...px, lowP, highP];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const pad = (max - min) * 0.08 || 1;
  const rowOf = (v: number) => Math.max(0, Math.min(rows - 1, Math.round(((max + pad - v) / (max - min + 2 * pad)) * (rows - 1))));
  const rh = rowOf(highP);
  const rl = rowOf(lowP);
  const dot = (c: number, r: number, rad: number, key: string, fill = "var(--ink)", op = 1) => <circle key={key} cx={c * PITCH + PITCH / 2} cy={r * PITCH + PITCH / 2} r={rad} fill={fill} fillOpacity={op} />;
  const shade = [];
  for (let c = 0; c < cols; c++) for (let r = rh + 1; r < rl; r++) shade.push(dot(c, r, 0.7, `s${c}-${r}`, "var(--ink)", 0.16));
  const line = [];
  for (let c = 0; c < cols; c++) line.push(dot(c, rh, 1.4, `h${c}`, "var(--ink)", 0.9), dot(c, rl, 1.4, `l${c}`, "var(--ink)", 0.9));
  const path = lineCells(px.map(rowOf)).map((d, i) => dot(d.col, d.row, 1.6, `p${i}`));
  const tr = rowOf(today);
  const labels = placeLabels(
    [
      { y: rh * PITCH, text: usdp(highP), color: "var(--ink)", k: "h" },
      { y: tr * PITCH, text: `Today ${usdp(today)}`, color: "var(--accent)", k: "t" },
      { y: rl * PITCH, text: usdp(lowP), color: "var(--ink)", k: "l" },
    ],
    16,
    8,
    height - 6,
  );
  return (
    <svg className="dots" width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Price band from ${usdp(lowP)} to ${usdp(highP)} around ETH at ${usdp(today)}`} style={{ maxWidth: width }}>
      {shade}
      {line}
      {path}
      <circle cx={(cols - 1) * PITCH + PITCH / 2} cy={tr * PITCH + PITCH / 2} r={3.6} fill="var(--accent)" />
      {labels.map((l) => (
        <text key={l.k} className="nn" x={cols * PITCH + 10} y={l.y + 4} fontSize={12} fill={l.color}>
          {l.text}
        </text>
      ))}
    </svg>
  );
}
