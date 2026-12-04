/**
 * Short, tidy text for a link shown in a chat bubble. The link itself
 * (href) never changes; only what the agent reads.
 *
 *   https://crm…/api/files/account-…/inbound/4861547747450451-IMG_2797.jpg
 *     > View file
 *   https://example.com/a/very/long/path?with=a&lot=of&query=params
 *     > example.com/a/very/long/path?with=a&lot=of…
 */

import { PRIVATE_FILE_PREFIX } from "@/lib/storage/private-files";

/** Longer links are cut to this many characters, plus "…". */
export const LINK_LABEL_MAX = 45;

/** What a stored file link reads as. */
export const FILE_LINK_LABEL = "View file";

/** What a link to a Google Sheet reads as. */
export const SHEET_LINK_LABEL = "Open in Google Sheet";

export function linkLabel(href: string): string {
  let url: URL | null = null;
  try {
    url = new URL(/^https?:\/\//i.test(href) ? href : `https://${href}`);
  } catch {
    url = null;
  }

  if (url && url.pathname.startsWith(PRIVATE_FILE_PREFIX)) return FILE_LINK_LABEL;
  if (url && url.hostname === "docs.google.com" && url.pathname.startsWith("/spreadsheets/")) {
    return SHEET_LINK_LABEL;
  }

  const plain = href.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  return plain.length > LINK_LABEL_MAX ? `${plain.slice(0, LINK_LABEL_MAX)}…` : href;
}
