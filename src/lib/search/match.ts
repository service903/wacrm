/**
 * Client-side "type to filter" matching for list screens (templates,
 * automations, broadcasts, flows, quick replies, knowledge, tags).
 *
 * - Case-insensitive and accent-insensitive.
 * - Underscores, hyphens and dots count as spaces, so "week 3" finds
 *   `australian_pr_week_3_is_your_occupation_on_the_list`.
 * - Every word of the query must appear somewhere in the fields, in any
 *   order ("pr roadmap" finds "australian_pr_week_8_your_pr_roadmap").
 */

export function normalizeForSearch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesSearch(
  query: string,
  fields: Array<string | null | undefined>,
): boolean {
  const words = normalizeForSearch(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeForSearch(fields.filter(Boolean).join(' '));
  return words.every((word) => haystack.includes(word));
}

/** Filter `items` by `query` against the fields `pick` returns. */
export function filterBySearch<T>(
  items: T[],
  query: string,
  pick: (item: T) => Array<string | null | undefined>,
): T[] {
  if (!query.trim()) return items;
  return items.filter((item) => matchesSearch(query, pick(item)));
}
