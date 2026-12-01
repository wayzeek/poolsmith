"use client";

import { useEffect } from "react";

/**
 * Inside the recording studio's stage window (a popup the studio opened and named "poolsmith-stage"), the left and
 * right arrow keys go back to the studio, so the presenter can keep stepping through the script while the app is on
 * screen. Anywhere else this does nothing.
 */
export function StageKeys() {
  useEffect(() => {
    if (window.name !== "poolsmith-stage" || !window.opener) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      // A slider or list in the app already used this key (the forge's range handles do): leave it there.
      if (e.defaultPrevented || !window.opener || (window.opener as Window).closed) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      // Only the studio (the opener) is told, and the message carries nothing but the direction.
      (window.opener as Window).postMessage({ type: "poolsmith-step", d: e.key === "ArrowRight" ? 1 : -1 }, "*");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
