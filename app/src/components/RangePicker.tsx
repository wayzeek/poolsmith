"use client";

import { useMemo, useRef, useState } from "react";
import { M, Stat } from "./ui";
import { PITCH, lineCells, placeLabels, resample } from "@/lib/dots";
import { BAND_MAX_TICKS, BAND_MIN_TICKS, bandLabel, bandPrices, clampHalfWidth, halfWidthAt, percentFrom, stepHalfWidth } from "@/lib/range";
import { priceOfTick, simulateWeek, type PathRules } from "@/lib/week-sim";
import { fmtPct } from "@/lib/format";
import { usd } from "@/lib/copy";

const H = 264;
/** A line can be grabbed anywhere within this many pixels of it, across the full width of the chart. */
const HIT = 16;
/** Arrow keys move one step (a tick spacing, 0.02%); PageUp and PageDown move ten. */
const PAGE_STEPS = 10;

const hours = (s: number) => {
  const h = Math.round(s / 3600);
  return h < 1 ? "None" : h < 48 ? `${h} h` : `${(h / 24).toFixed(1)} days`;
};

type Handle = "high" | "low";

/**
 * Set the price range on the chart itself, on one price scale. Last week's ETH moves run left to right as a dot line,
 * scaled to end exactly at today's price, which is where the band is anchored: two dotted lines across the whole chart
 * with light dot shading between. The vault re-centres the band on the price, so the lines move together. Drag a line
 * anywhere along it, drag a handle, or press in empty space to set the band to that distance from today.
 * The same rules are replayed on the scaled path: blue marks where the band would have moved back to the price, with
 * the past bands as fainter segments.
 *
 * The chart's vertical range comes from the path and from the picker's limits (BAND_MIN_TICKS to BAND_MAX_TICKS, see
 * lib/range.ts), never from the band itself, so dragging cannot rescale it.
 */
export function RangePicker({
  prices,
  times,
  today,
  rules,
  presets,
  onHalfWidth,
  onPreset,
  week,
  width = 628,
}: {
  prices: number[];
  times: number[];
  today: number;
  rules: PathRules;
  presets: { label: string; halfWidth: number }[];
  onHalfWidth: (halfWidth: number) => void;
  /** A quick pick was chosen: the starting point with this name. Defaults to setting the band alone. */
  onPreset?: (label: string) => void;
  week: string;
  /** Drawn at this width, so a phone gets readable labels rather than a shrunken desktop chart. */
  width?: number;
}) {
  const W = width;
  const LABEL_MARGIN = W < 480 ? 108 : 124;
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Handle | null>(null);
  const [near, setNear] = useState(false);
  // One price scale: the week's path is scaled to end at today's price. Percentages are unchanged by scaling.
  const scaled = useMemo(() => {
    const end = prices[prices.length - 1];
    return end > 0 ? prices.map((p) => (p * today) / end) : prices;
  }, [prices, today]);
  const sim = useMemo(() => simulateWeek(scaled, times, rules), [scaled, times, rules.halfWidth, rules.trigger, rules.cooldown, rules.maxRebalancesPerDay]); // eslint-disable-line react-hooks/exhaustive-deps

  const cols = Math.floor((W - LABEL_MARGIN) / PITCH);
  const rows = Math.floor(H / PITCH);
  const band = bandPrices(today, rules.halfWidth);
  const widest = bandPrices(today, BAND_MAX_TICKS);
  const narrowest = bandPrices(today, BAND_MIN_TICKS);

  const view = useMemo(() => {
    const px = resample(scaled, cols);
    const lo = resample(sim.bandLower.map(priceOfTick), cols);
    const hi = resample(sim.bandUpper.map(priceOfTick), cols);
    const all = [...scaled, today, widest.low, widest.high];
    const min = Math.min(...all);
    const max = Math.max(...all);
    const pad = (max - min) * 0.04 || 1;
    return { px, lo, hi, min: min - pad, max: max + pad };
  }, [scaled, sim, cols, today, widest.low, widest.high]);

  const span = view.max - view.min;
  const yOf = (p: number) => ((view.max - p) / span) * (rows - 1) * PITCH + PITCH / 2;
  const rowOf = (p: number) => Math.max(0, Math.min(rows - 1, Math.round(((view.max - p) / span) * (rows - 1))));
  const priceAtY = (y: number) => view.max - ((y - PITCH / 2) / ((rows - 1) * PITCH)) * span;
  const yHigh = yOf(band.high);
  const yLow = yOf(band.low);

  const localY = (clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return ((clientY - r.top) / r.height) * H;
  };
  const setFromY = (y: number) => onHalfWidth(clampHalfWidth(halfWidthAt(today, priceAtY(y))));
  const handleAt = (y: number): Handle => (Math.abs(y - yHigh) <= HIT ? "high" : Math.abs(y - yLow) <= HIT ? "low" : priceAtY(y) >= today ? "high" : "low");

  const set = (h: number) => onHalfWidth(clampHalfWidth(h));
  const keyMove = (handle: Handle, e: React.KeyboardEvent) => {
    // Raising a price is wider for the high handle and narrower for the low one.
    const sign = handle === "high" ? 1 : -1;
    const raise = (steps: number) => set(stepHalfWidth(rules.halfWidth, sign === 1 ? 1 : -1, steps));
    const lower = (steps: number) => set(stepHalfWidth(rules.halfWidth, sign === 1 ? -1 : 1, steps));
    switch (e.key) {
      case "ArrowUp":
      case "ArrowRight":
        return e.preventDefault(), raise(e.shiftKey ? PAGE_STEPS : 1);
      case "ArrowDown":
      case "ArrowLeft":
        return e.preventDefault(), lower(e.shiftKey ? PAGE_STEPS : 1);
      case "PageUp":
        return e.preventDefault(), raise(PAGE_STEPS);
      case "PageDown":
        return e.preventDefault(), lower(PAGE_STEPS);
      case "Home": // the lowest price this handle can take
        return e.preventDefault(), set(handle === "high" ? BAND_MIN_TICKS : BAND_MAX_TICKS);
      case "End":
        return e.preventDefault(), set(handle === "high" ? BAND_MAX_TICKS : BAND_MIN_TICKS);
    }
  };

  const plotW = cols * PITCH;
  const rowHigh = rowOf(band.high);
  const rowLow = rowOf(band.low);
  const across = (row: number) => Array.from({ length: cols }, (_, col) => ({ col, row }));
  const shade: { col: number; row: number }[] = [];
  for (let c = 0; c < cols; c++) for (let r = rowHigh; r <= rowLow; r++) shade.push({ col: c, row: r });
  const pastLines = [view.hi, view.lo].map((line) => lineCells(line.map(rowOf)));
  const inner =
    rules.trigger < rules.halfWidth
      ? [0, 1].map((side) =>
          lineCells(
            Array.from({ length: cols }, (_, c) => {
              const at = Math.round((c / (cols - 1)) * (sim.bandLower.length - 1));
              const centre = (sim.bandLower[at] + sim.bandUpper[at]) / 2;
              return rowOf(priceOfTick(centre + (side ? rules.trigger : -rules.trigger)));
            }),
          ),
        )
      : [];
  const moveCols = sim.moves.map((m) => Math.round((m.index / (scaled.length - 1)) * (cols - 1)));
  const pxRows = view.px.map(rowOf);

  // Right-edge labels: the two prices, today's price, and the width pair on a line of its own under today's, laid out
  // together so none can overlap, whatever the band.
  const labels = placeLabels(
    [
      { y: yHigh, text: usd(band.high), color: "var(--ink)", key: "high" },
      { y: yOf(today), h: 16, text: `Today ${usd(today)}`, color: "var(--accent)", key: "today", sub: bandLabel(rules.halfWidth) },
      { y: yLow, text: usd(band.low), color: "var(--ink)", key: "low" },
    ],
    17,
    8,
    H - 6,
  );

  const renderHandle = (which: Handle, y: number) => {
    const price = which === "high" ? band.high : band.low;
    const min = which === "high" ? narrowest.high : widest.low;
    const max = which === "high" ? widest.high : narrowest.low;
    return (
      <g
        key={which}
        role="slider"
        tabIndex={0}
        aria-label={which === "high" ? "High price" : "Low price"}
        aria-orientation="vertical"
        aria-valuemin={Math.round(min)}
        aria-valuemax={Math.round(max)}
        aria-valuenow={Math.round(price)}
        aria-valuetext={`${usd(price)}, ${percentFrom(today, price) > 0 ? "+" : "−"}${fmtPct(Math.abs(percentFrom(today, price)))}% from today`}
        className="handle"
        onKeyDown={(e) => keyMove(which, e)}
      >
        <circle cx={plotW - 2} cy={y} r={drag === which ? 8 : 6} className="knob" fill="var(--paper)" stroke="var(--ink)" strokeWidth={2} />
      </g>
    );
  };

  const customBand = presets.every((p) => p.halfWidth !== rules.halfWidth);
  return (
    <section aria-label="Price band">
      <div className="quick" role="group" aria-label="Quick picks">
        {presets.map((p) => (
          <button key={p.label} type="button" aria-pressed={p.halfWidth === rules.halfWidth} onClick={() => (onPreset ? onPreset(p.label) : onHalfWidth(p.halfWidth))}>
            {p.label}
          </button>
        ))}
        {customBand ? (
          <span className="custom" aria-current="true">
            Custom
          </span>
        ) : null}
      </div>
      <svg
        ref={svgRef}
        className={`dots rangepicker${drag ? " dragging" : ""}`}
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={`ETH over ${week}, scaled to end at today's price, with the band these rules keep around it`}
        style={{ maxWidth: W, touchAction: "pan-y", cursor: drag || near ? "ns-resize" : "pointer" }}
        onPointerDown={(e) => {
          const y = localY(e.clientY);
          const which = handleAt(y);
          svgRef.current!.setPointerCapture(e.pointerId);
          setDrag(which);
          setFromY(y);
        }}
        onPointerMove={(e) => {
          const y = localY(e.clientY);
          if (drag) setFromY(y);
          else setNear(Math.abs(y - yHigh) <= HIT || Math.abs(y - yLow) <= HIT);
        }}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => setNear(false)}
      >
        <rect x={0} y={0} width={W} height={H} fill="transparent" />
        {/* Vertical swipes scroll the page; a touch that starts on a line or a handle drags the band instead. */}
        <rect x={0} y={yHigh - HIT} width={W} height={HIT * 2} fill="transparent" style={{ touchAction: "none" }} />
        <rect x={0} y={yLow - HIT} width={W} height={HIT * 2} fill="transparent" style={{ touchAction: "none" }} />
        <g fill="var(--ink)" fillOpacity={0.16}>
          {shade.map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={0.7} />
          ))}
        </g>
        <g fill="var(--ink)" fillOpacity={0.22}>
          {pastLines.flat().map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={0.9} />
          ))}
        </g>
        <g fill="var(--ink)" fillOpacity={0.3}>
          {inner.flat().map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={0.9} />
          ))}
        </g>
        <g fill="var(--ink)" fillOpacity={0.9}>
          {[across(rowHigh), across(rowLow)].flat().map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={1.4} />
          ))}
        </g>
        <g fill="var(--ink)">
          {lineCells(pxRows).map((d, i) => (
            <circle key={i} cx={d.col * PITCH + PITCH / 2} cy={d.row * PITCH + PITCH / 2} r={1.6} />
          ))}
        </g>
        <g fill="var(--accent)">
          {moveCols.map((c, i) => (
            <circle key={i} cx={c * PITCH + PITCH / 2} cy={pxRows[c] * PITCH + PITCH / 2} r={4} />
          ))}
          <circle cx={(cols - 1) * PITCH + PITCH / 2} cy={yOf(today)} r={3.6} />
        </g>
        {labels.map((l) => (
          <text key={l.key} className="nn" x={plotW + 14} y={l.y + 4} fontSize={12} fill={l.color}>
            {l.text}
            {"sub" in l && l.sub ? <tspan x={plotW + 14} dy={16} fill="var(--muted)">{l.sub}</tspan> : null}
          </text>
        ))}
        {renderHandle("high", yHigh)}
        {renderHandle("low", yLow)}
      </svg>
      <p className="say">{`This band on ETH's real price over ${week}, scaled to end at today's price. The blue dots are where it would have moved back.`}</p>
      <div className="strip strip3" style={{ marginTop: "var(--s2)" }}>
        <Stat label="Moves"><M>{`${sim.moves.length} ${sim.moves.length === 1 ? "move" : "moves"}`}</M></Stat>
        <Stat label="In band"><M>{`${Math.round(sim.insideShare * 100)}%`}</M></Stat>
        <Stat label="Longest out"><M>{hours(sim.longestOutside)}</M></Stat>
      </div>
      <div className="pricefields">
        <PriceField
          label="Low price"
          price={band.low}
          pct={percentFrom(today, band.low)}
          lowest={widest.low}
          highest={narrowest.low}
          valid={(v) => v < today}
          invalidText={`Below today's price, ${usd(today)}.`}
          onLower={() => set(stepHalfWidth(rules.halfWidth, 1))}
          onRaise={() => set(stepHalfWidth(rules.halfWidth, -1))}
          onCommit={(v) => onHalfWidth(halfWidthAt(today, v))}
        />
        <PriceField
          label="High price"
          price={band.high}
          pct={percentFrom(today, band.high)}
          lowest={narrowest.high}
          highest={widest.high}
          valid={(v) => v > today}
          invalidText={`Above today's price, ${usd(today)}.`}
          onLower={() => set(stepHalfWidth(rules.halfWidth, -1))}
          onRaise={() => set(stepHalfWidth(rules.halfWidth, 1))}
          onCommit={(v) => onHalfWidth(halfWidthAt(today, v))}
        />
      </div>
      <p className="say">The band stays centred on today&apos;s price, so changing one price moves the other.</p>
    </section>
  );
}

function PriceField({
  label,
  price,
  pct,
  lowest,
  highest,
  valid,
  invalidText,
  onLower,
  onRaise,
  onCommit,
}: {
  label: string;
  price: number;
  pct: number;
  lowest: number;
  highest: number;
  valid: (v: number) => boolean;
  invalidText: string;
  onLower: () => void;
  onRaise: () => void;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? price.toFixed(2);
  const change = (text: string) => {
    setDraft(text);
    const v = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(v) || v <= 0) return setError(null); // still typing
    if (!valid(v)) return setError(invalidText);
    // Typed prices outside the picker's limits are refused with the limits named, never silently moved.
    if (v < lowest - 0.005 || v > highest + 0.005) return setError(`${usd(lowest)} to ${usd(highest)} here.`);
    setError(null);
    onCommit(v);
  };
  return (
    <div className="pricefield">
      <span className="lbl">{label}</span>
      <div className={`inp${error ? " err" : ""}`}>
        <button type="button" aria-label={`${label}: one step lower`} onClick={onLower}>−</button>
        <input
          aria-label={label}
          aria-invalid={error ? true : undefined}
          inputMode="decimal"
          value={shown}
          onFocus={() => setDraft(price.toFixed(2))}
          onBlur={() => {
            setDraft(null);
            setError(null);
          }}
          onChange={(e) => change(e.target.value)}
        />
        <button type="button" aria-label={`${label}: one step higher`} onClick={onRaise}>+</button>
      </div>
      {error ? <span className="msg">{error}</span> : <span className="note">{`${pct > 0 ? "+" : "−"}${fmtPct(Math.abs(pct))}% from today`}</span>}
    </div>
  );
}
