/**
 * Compact "time since" for lists, the way chat apps show it:
 * now · 5m · 2h · 3d · 28 Nov · 28 Nov 2025.
 */
export function shortRelativeTime(
  value: string | number | Date,
  now: number = Date.now(),
  locale?: string,
): string {
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return "";
  const diff = Math.max(0, now - at);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale ?? "en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(at);
}
