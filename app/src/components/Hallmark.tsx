"use client";

import { useId, type ReactNode } from "react";

/*
 * A hallmark is four punches struck beside each other, like the maker's, standard, office and date marks on
 * sterling silver. Every shape and glyph is read from the 32 bytes of the hash, so one configuration always
 * strikes the same row. The fourth mark is the date letter: it records whether this was the first registration
 * of the configuration (a clean strike with a pip above the letter) or a copy (struck twice, off register, with
 * a score through the letter).
 */

const SHAPES: string[] = [
  // shield
  "M8 6 H56 V38 C56 54 44 64 32 68 C20 64 8 54 8 38 Z",
  // oval
  "M32 5 C50 5 58 20 58 36 C58 52 50 67 32 67 C14 67 6 52 6 36 C6 20 14 5 32 5 Z",
  // rectangle with cut corners
  "M16 6 H48 L58 16 V56 L48 66 H16 L6 56 V16 Z",
  // quatrefoil
  "M18.17 22.17 A14 14 0 1 1 45.83 22.17 A14 14 0 1 1 45.83 49.83 A14 14 0 1 1 18.17 49.83 A14 14 0 1 1 18.17 22.17 Z",
  // lozenge
  "M32 4 L58 36 L32 68 L6 36 Z",
  // circle
  "M2 36 A30 30 0 1 0 62 36 A30 30 0 1 0 2 36 Z",
  // arch
  "M8 68 V32 A24 24 0 0 1 56 32 V68 Z",
  // hexagon
  "M32 4 L58 20 V52 L32 68 L6 52 V20 Z",
];

const LETTERS = "ABCDEFGHJKLMNPRSTUVWXYZ";
const letter = (b: number) => LETTERS[b % LETTERS.length];

function bytesOf(hash: string): number[] {
  const hex = hash.replace(/^0x/, "").padEnd(64, "0");
  return Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0);
}

function Rosette({ n }: { n: number }) {
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return <circle key={i} cx={32 + Math.cos(a) * 11} cy={36 + Math.sin(a) * 11} r={6.2} />;
      })}
      <circle cx={32} cy={36} r={4} />
    </g>
  );
}

function Chevrons({ n }: { n: number }) {
  return (
    <g fill="none" strokeWidth={4.2} strokeLinejoin="miter">
      {Array.from({ length: n }, (_, i) => {
        const y = 36 - ((n - 1) * 8) / 2 + i * 8;
        return <path key={i} d={`M18 ${y + 6} L32 ${y - 5} L46 ${y + 6}`} />;
      })}
    </g>
  );
}

function Tower() {
  return (
    <path
      fillRule="evenodd"
      d="M20 22 H25 V27 H29.5 V22 H34.5 V27 H39 V22 H44 V34 H41 V54 H23 V34 H20 Z M29 54 V43 A3 3 0 0 1 35 43 V54 Z"
    />
  );
}

function Star({ n }: { n: number }) {
  const pts = Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 === 0 ? 20 : 8.5;
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    return `${(32 + Math.cos(a) * r).toFixed(2)},${(37 + Math.sin(a) * r).toFixed(2)}`;
  });
  return <polygon points={pts.join(" ")} />;
}

function Sun({ n }: { n: number }) {
  return (
    <g>
      <path d="M20 50 A12 12 0 0 1 44 50 Z" />
      {Array.from({ length: n }, (_, i) => {
        const a = Math.PI + ((i + 0.5) / n) * Math.PI;
        const x1 = 32 + Math.cos(a) * 16;
        const y1 = 50 + Math.sin(a) * 16;
        const x2 = 32 + Math.cos(a) * 25;
        const y2 = 50 + Math.sin(a) * 25;
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={3.6} />;
      })}
    </g>
  );
}

function Grid({ a, b }: { a: number; b: number }) {
  const bits = (a << 8) | b;
  const cells: ReactNode[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      if ((bits >> (row * 3 + col)) & 1 || (row === 2 && col === 2)) {
        for (const c of col === 2 ? [2] : [col, 4 - col]) {
          cells.push(<rect key={`${row}-${c}`} x={14.5 + c * 7} y={19 + row * 7} width={6.2} height={6.2} />);
        }
      }
    }
  }
  return <g>{cells}</g>;
}

function emblem(kind: number, v: number): ReactNode {
  switch (kind % 5) {
    case 0:
      return <Rosette n={5 + (v % 4)} />;
    case 1:
      return <Chevrons n={2 + (v % 3)} />;
    case 2:
      return <Tower />;
    case 3:
      return <Star n={5 + (v % 3)} />;
    default:
      return <Sun n={5 + (v % 4)} />;
  }
}

const GLYPH_FONT = { fontFamily: "var(--font-archivo), sans-serif", fontWeight: 900, fontVariationSettings: '"wdth" 125' };

function Mark({
  shape,
  children,
  copy = false,
  uid,
}: {
  shape: number;
  children: ReactNode;
  copy?: boolean;
  uid: string;
}) {
  const d = SHAPES[shape % SHAPES.length];
  const clip = `${uid}-clip`;
  return (
    <svg viewBox="-4 -2 72 78" className="mark" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}>
          <path d={d} />
        </clipPath>
      </defs>
      {copy && (
        // the first strike, off register
        <g transform="translate(-3.2 2.4)">
          <path d={d} className="mark-ghost" />
        </g>
      )}
      <path d={d} transform="translate(1.1 1.3)" className="mark-light" />
      <path d={d} className="mark-body" />
      <g clipPath={`url(#${clip})`}>
        <path d={d} transform="translate(1.9 2.3)" className="mark-inner-shadow" />
      </g>
      <path d={d} className="mark-edge" />
      <path d={d} className="mark-heat" />
      <g>
        <g transform="translate(0.7 0.8)" className="glyph-light">
          {children}
        </g>
        <g className="glyph">{children}</g>
      </g>
    </svg>
  );
}

export type HallmarkSize = "sm" | "md" | "lg";

export function Hallmark({
  hash,
  isCopy = false,
  size = "md",
  heat,
  label,
}: {
  hash: string;
  isCopy?: boolean;
  size?: HallmarkSize;
  /**
   * Where the metal is in the forge: "hot" while the rules are still being set, "pending" while the forge
   * transaction is in flight, "struck" once it has landed (the punches drop in turn and the plate cools).
   * Leave unset for anything already forged.
   */
  heat?: "hot" | "pending" | "struck";
  label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const b = bytesOf(hash);
  const text = (t: string, size: number) => (
    <text x={32} y={36} textAnchor="middle" dominantBaseline="central" fontSize={size} style={GLYPH_FONT} stroke="none">
      {t}
    </text>
  );
  const marks: ReactNode[] = [
    // maker's mark: two letters
    <Mark key="maker" shape={b[2]} uid={`${uid}a`}>
      {text(letter(b[0]) + letter(b[1]), 25)}
    </Mark>,
    // standard mark: an emblem
    <Mark key="standard" shape={b[10]} uid={`${uid}b`}>
      {emblem(b[8], b[9])}
    </Mark>,
    // office mark: a symmetric pattern of struck squares
    <Mark key="office" shape={b[18]} uid={`${uid}c`}>
      <Grid a={b[16]} b={b[17]} />
    </Mark>,
    // date letter: first registration or copy
    <Mark key="date" shape={b[25]} copy={isCopy} uid={`${uid}d`}>
      {text(letter(b[24]), 34)}
      {isCopy ? (
        <line x1={14} y1={56} x2={50} y2={16} strokeWidth={3.4} className="glyph-score" />
      ) : (
        <circle cx={32} cy={14} r={3} />
      )}
    </Mark>,
  ];
  return (
    <span
      className={`hallmark hallmark-${size}${heat === "pending" ? " hot pending" : heat ? ` ${heat}` : ""}`}
      role="img"
      aria-label={label ?? `Hallmark ${hash}${isCopy ? ", a copy" : ", first registered"}`}
    >
      {marks}
    </span>
  );
}
