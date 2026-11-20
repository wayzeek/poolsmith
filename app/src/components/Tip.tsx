"use client";

import { useId, useState, type ReactNode } from "react";

/**
 * A hover and focus explanation for a small mark (badge, hallmark, icon button). The text sits in a quiet panel under
 * the mark, so the mark needs no caption. It is linked as the mark's description, stays open while hovered, and Escape
 * hides it. `focusable` makes the mark itself a tab stop; leave it off in dense table rows (the text is still the
 * description) and when the child is already a button or link (its own focus shows the tip).
 */
export function Tip({ text, children, focusable = false }: { text: string; children: ReactNode; focusable?: boolean }) {
  const id = useId();
  const [hidden, setHidden] = useState(false);
  return (
    <span
      className={`tip${hidden ? " tiphide" : ""}`}
      tabIndex={focusable ? 0 : undefined}
      aria-describedby={id}
      onKeyDown={(e) => e.key === "Escape" && setHidden(true)}
      onMouseLeave={() => setHidden(false)}
      onBlur={() => setHidden(false)}
    >
      {children}
      <span id={id} className="tiptext" role="tooltip">{text}</span>
    </span>
  );
}
