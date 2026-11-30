"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A hover, focus and tap explanation for a small mark (badge, hallmark, icon button). The text sits in a quiet panel under
 * the mark, so the mark needs no caption. It is linked as the mark's description, stays open while hovered, and Escape
 * hides it. `focusable` makes the mark itself a tab stop; leave it off in dense table rows (the text is still the
 * description) and when the child is already a button or link (its own focus shows the tip).
 */
export function Tip({ text, children, focusable = false, className = "", label }: { text: string; children: ReactNode; focusable?: boolean; className?: string; /** Names a mark that has no text of its own, such as a canvas. */ label?: string }) {
  const id = useId();
  const [hidden, setHidden] = useState(false);
  // A tap opens the text on a touch screen, where there is no hover; leaving or a second tap closes it.
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  // A tap anywhere else closes an open tip.
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <span
      ref={ref}
      className={`tip${className ? ` ${className}` : ""}${hidden ? " tiphide" : ""}${open ? " tipopen" : ""}`}
      tabIndex={focusable ? 0 : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-describedby={id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        setHidden(true);
        // The tip has used this Escape, so a surrounding control should not also react to it.
        e.preventDefault();
      }}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("a")) setOpen((o) => !o);
      }}
      onMouseLeave={() => {
        setHidden(false);
        setOpen(false);
      }}
      onBlur={() => {
        setHidden(false);
        setOpen(false);
      }}
    >
      {children}
      <span id={id} className="tiptext" role="tooltip">{text}</span>
    </span>
  );
}
