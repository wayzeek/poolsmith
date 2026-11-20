import { useId } from "react";

const CARTOUCHE = "M7 2 H57 L62 7 V29 L57 34 H7 L2 29 V7 Z";
const P = "M13.5 27.5 V8.5 H20.2 A5.4 5.4 0 0 1 20.2 19.3 H13.5";
const S =
  "M51.5 12 C50 9.5 47.5 9 45.5 9 C42.3 9 40.5 10.8 40.5 13.2 C40.5 15.8 42.8 16.6 45.8 17.6 C49 18.7 51.5 19.6 51.5 22.8 C51.5 25.4 49 27 45.8 27 C43 27 40.8 26 39.5 23.5";

/**
 * Poolsmith's own maker's mark: the initials P and S in a cartouche punch, a pellet between them, drawn in the
 * same recessed-and-embossed language as the hallmark punches. Keep this in step with src/app/icon.svg.
 */
export function MakerMark() {
  const clip = `${useId().replace(/:/g, "")}-maker`;
  return (
    <svg viewBox="-1 -1 66 38" className="maker" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}>
          <path d={CARTOUCHE} />
        </clipPath>
      </defs>
      <path d={CARTOUCHE} transform="translate(1 1.2)" className="maker-light" />
      <path d={CARTOUCHE} className="maker-body" />
      <g clipPath={`url(#${clip})`}>
        <path d={CARTOUCHE} transform="translate(1.6 2)" className="maker-inner" />
      </g>
      <path d={CARTOUCHE} className="maker-edge" />
      <g transform="translate(0.6 0.7)">
        <path d={P} className="maker-letters-light" />
        <path d={S} className="maker-letters-light" />
        <circle cx={32} cy={18} r={2.4} fill="var(--mark-ink-light)" />
      </g>
      <path d={P} className="maker-letters" />
      <path d={S} className="maker-letters" />
      <circle cx={32} cy={18} r={2.4} className="maker-pellet" />
    </svg>
  );
}
