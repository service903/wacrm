// A person's own arrangement of the app screen: for each group, the app
// addresses in order. Kept in profiles.app_layout (migration 121).

export const APP_GROUPS = ["daily", "sales", "marketing", "more"] as const;

export type AppGroup = (typeof APP_GROUPS)[number];

export type AppLayout = Record<AppGroup, string[]>;

/**
 * The arrangement to show for the apps this person can see. Saved places
 * come first; an app the saved layout does not mention (a new one, or one
 * switched on later) goes to the end of its standard group.
 */
export function arrangeApps(
  apps: readonly { href: string; group: AppGroup }[],
  saved: unknown,
): AppLayout {
  const layout: AppLayout = { daily: [], sales: [], marketing: [], more: [] };
  const waiting = new Set(apps.map((app) => app.href));
  const stored = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  for (const group of APP_GROUPS) {
    const list = stored[group];
    if (!Array.isArray(list)) continue;
    for (const href of list) {
      if (typeof href === "string" && waiting.delete(href)) layout[group].push(href);
    }
  }
  for (const app of apps) {
    if (waiting.has(app.href)) layout[app.group].push(app.href);
  }
  return layout;
}

export function groupOf(layout: AppLayout, href: string): AppGroup | undefined {
  return APP_GROUPS.find((group) => layout[group].includes(href));
}

/**
 * Moves an app to where another app is, or to the end of a group when
 * `over` names the group itself.
 */
export function moveApp(layout: AppLayout, href: string, over: string): AppLayout {
  const from = groupOf(layout, href);
  const to = APP_GROUPS.find((group) => group === over) ?? groupOf(layout, over);
  if (!from || !to || href === over) return layout;
  const index = layout[to].indexOf(over);
  const next: AppLayout = { ...layout, [from]: layout[from].filter((h) => h !== href) };
  const target = [...next[to]];
  target.splice(index < 0 ? target.length : index, 0, href);
  next[to] = target;
  return next;
}

export function sameLayout(a: AppLayout, b: AppLayout): boolean {
  return APP_GROUPS.every((group) => a[group].join() === b[group].join());
}
