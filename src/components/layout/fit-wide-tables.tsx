"use client";

import { useEffect } from "react";

/** A table box is never made shorter than this. */
const MIN_HEIGHT = 320;
const GAP = 12;

/**
 * How tall a wide table's box may be so that its left and right scroll bar
 * stays inside the window: the room below the box when the page is at the
 * top, or the whole window when too much sits above it.
 */
export function tableBoxHeight(windowHeight: number, topInPage: number): number {
  const below = windowHeight - topInPage - GAP;
  return Math.round(below >= MIN_HEIGHT ? below : Math.max(MIN_HEIGHT, windowHeight - GAP));
}

/**
 * Every table or board too wide for the screen scrolls inside its own box,
 * with table headings staying on top. Those that fit are left alone. A board
 * that is not a table asks for this with data-fit-box.
 */
export function FitWideTables() {
  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".app-shell main");
    if (!main) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      main.querySelectorAll<HTMLElement>("table, [data-fit-box]").forEach((found) => {
        const box = found instanceof HTMLTableElement ? found.parentElement : found;
        if (!box || !["auto", "scroll"].includes(getComputedStyle(box).overflowX)) return;
        const wide = found === box ? box.scrollWidth > box.clientWidth + 1 : found.offsetWidth > box.clientWidth + 1;
        if (!wide) {
          if (box.dataset.fit !== undefined) {
            delete box.dataset.fit;
            box.style.maxHeight = "";
            box.style.overflowY = "";
          }
          return;
        }
        const top = box.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
        const height = `${tableBoxHeight(main.clientHeight, top)}px`;
        // Only on a change, so this cannot set off another round.
        if (box.style.maxHeight !== height) box.style.maxHeight = height;
        if (box.dataset.fit === undefined) {
          box.dataset.fit = "";
          box.style.overflowY = "auto";
        }
      });
    };
    const soon = () => {
      if (!frame) frame = window.setTimeout(fit, 50);
    };
    const changes = new MutationObserver(soon);
    changes.observe(main, { childList: true, subtree: true });
    const sizes = new ResizeObserver(soon);
    sizes.observe(main);
    soon();
    return () => {
      changes.disconnect();
      sizes.disconnect();
      if (frame) window.clearTimeout(frame);
    };
  }, []);
  return null;
}
