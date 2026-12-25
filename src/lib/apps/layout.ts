// A person's own order of the apps on the app screen: their addresses.
// Kept in profiles.app_layout (migration 121).

export type AppLayout = string[];

/** Layouts saved while the screen had headings were lists per group. */
const OLD_GROUPS = ["daily", "sales", "marketing", "more"];

function savedOrder(saved: unknown): unknown[] {
  if (Array.isArray(saved)) return saved;
  if (!saved || typeof saved !== "object") return [];
  const groups = saved as Record<string, unknown>;
  return OLD_GROUPS.flatMap((group) => (Array.isArray(groups[group]) ? groups[group] : []));
}

/**
 * The order to show for the apps this person can see. Saved places come
 * first; an app the saved order does not mention (a new one, or one
 * switched on later) goes to the end.
 */
export function arrangeApps(apps: readonly { href: string }[], saved: unknown): AppLayout {
  const waiting = new Set(apps.map((app) => app.href));
  const layout: AppLayout = [];
  for (const href of savedOrder(saved)) {
    if (typeof href === "string" && waiting.delete(href)) layout.push(href);
  }
  return [...layout, ...waiting];
}

export function sameLayout(a: AppLayout, b: AppLayout): boolean {
  return a.join() === b.join();
}
