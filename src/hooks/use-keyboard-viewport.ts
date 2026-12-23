"use client";

import { useEffect } from "react";

/** Browser bars move the height by less than this; keyboards by more. */
const MIN_KEYBOARD_PX = 120;

/**
 * Height left above the on-screen keyboard, or null when no keyboard is
 * open. A pinch-zoomed page also has a smaller visual viewport, so it is
 * ignored.
 */
export function heightAboveKeyboard(view: {
  layoutHeight: number;
  visualHeight: number;
  scale: number;
}): number | null {
  if (Math.abs(view.scale - 1) > 0.01) return null;
  if (view.layoutHeight - view.visualHeight < MIN_KEYBOARD_PX) return null;
  return Math.round(view.visualHeight);
}

/**
 * On iPhone (and Android Chrome) the keyboard covers the page instead of
 * making it shorter, so `100dvh` still counts the hidden part and the
 * inbox reply box ends up behind the keyboard. While a keyboard is open
 * this publishes the visible height as `--app-height` on <html>; layouts
 * use `var(--app-height, 100dvh)`.
 *
 * The shell never scrolls the page itself, so any nudge the browser gives
 * it (to reveal a focused field) is snapped back.
 */
export function useKeyboardViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;

    const sync = () => {
      const height = viewport
        ? heightAboveKeyboard({
            layoutHeight: Math.max(window.innerHeight, root.clientHeight),
            visualHeight: viewport.height,
            scale: viewport.scale,
          })
        : null;
      if (height === null) root.style.removeProperty("--app-height");
      else root.style.setProperty("--app-height", `${height}px`);

      const panned = height !== null && viewport !== null && viewport.offsetTop > 0;
      if (window.scrollY !== 0 || window.scrollX !== 0 || panned) window.scrollTo(0, 0);
    };

    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      root.style.removeProperty("--app-height");
    };
  }, []);
}
