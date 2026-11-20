"use client";

import { useEffect, useRef, useState } from "react";
import { fmtDate, fmtDay } from "@/lib/format";

export type Series = {
  id: string;
  label: string;
  values: number[];
  color: string;
  dash?: string;
  width?: number;
  /** Colour of the segment ending at point i, for lines that change colour as they cross another line. */
  colorAt?: (i: number) => string;
};

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const rough = span / count;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
  return out;
}

export function LineChart({
  times,
  series,
  format,
  height = 240,
  label,
  tipFormat,
}: {
  times: number[];
  series: Series[];
  format: (n: number) => string;
  height?: number;
  label: string;
  tipFormat?: (n: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    setWidth(Math.max(260, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const n = times.length;
  const all = series.flatMap((s) => s.values);
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const pad = (hi - lo || Math.abs(hi) * 0.02 || 1) * 0.08;
  lo -= pad;
  hi += pad;
  const ticks = niceTicks(lo, hi);
  const left = Math.min(74, 14 + Math.max(...ticks.map((t) => format(t).length)) * 7);
  const right = 8;
  const top = 10;
  const bottom = 26;
  const w = width - left - right;
  const h = height - top - bottom;
  const x = (i: number) => left + (n > 1 ? (i / (n - 1)) * w : 0);
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * h;

  const dayStep = width < 520 ? 48 : 24;
  const xTicks: number[] = [];
  for (let i = 0; i < n; i += dayStep) xTicks.push(i);

  function paths(s: Series): { d: string; color: string }[] {
    const pt = (i: number) => `${x(i).toFixed(1)} ${y(s.values[i]).toFixed(1)}`;
    if (!s.colorAt) return [{ d: "M" + s.values.map((_, i) => pt(i)).join(" L"), color: s.color }];
    const runs: { d: string; color: string }[] = [];
    let cur: { d: string; color: string } | null = null;
    for (let i = 1; i < s.values.length; i++) {
      const c = s.colorAt(i);
      if (!cur || cur.color !== c) {
        cur = { d: `M${pt(i - 1)}`, color: c };
        runs.push(cur);
      }
      cur.d += ` L${pt(i)}`;
    }
    return runs;
  }

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    setHover(Math.min(n - 1, Math.max(0, Math.round((px / box.width) * (n - 1)))));
  }

  const tipLeft = hover !== null ? x(hover) : 0;
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={left + w} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={left - 8} y={y(t)} textAnchor="end" dominantBaseline="central">
              {format(t)}
            </text>
          </g>
        ))}
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : "middle"}>
            {fmtDay(times[i])}
          </text>
        ))}
        {series.map((s) =>
          paths(s).map((p, i) => (
            <path
              key={`${s.id}-${i}`}
              d={p.d}
              fill="none"
              stroke={p.color}
              strokeWidth={s.width ?? 2}
              strokeDasharray={s.dash}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )),
        )}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={top} y2={top + h} stroke="var(--pewter)" strokeWidth={1} />
            {series.map((s) => (
              <circle key={s.id} cx={x(hover)} cy={y(s.values[hover])} r={3.5} fill={s.colorAt ? s.colorAt(Math.max(1, hover)) : s.color} />
            ))}
          </g>
        )}
        <rect
          x={left}
          y={top}
          width={w}
          height={h}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          style={{ touchAction: "pan-y" }}
        />
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: tipLeft > width / 2 ? undefined : tipLeft + 12, right: tipLeft > width / 2 ? width - tipLeft + 12 : undefined, top: 6 }}>
          <div>{fmtDate(times[hover])}</div>
          {series.map((s) => (
            <div key={s.id}>
              {s.label}: {(tipFormat ?? format)(s.values[hover])}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
