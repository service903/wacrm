/**
 * Short, tidy text for a link shown in a chat bubble. The link itself
 * (href) never changes; only what the agent reads.
 *
 *   https://crm…/api/files/account-…/inbound/4861547747450451-IMG_2797.jpg
 *     > IMG_2797.jpg
 *   https://example.com/a/very/long/path?with=a&lot=of&query=params
 *     > example.com/a/very/long/path?with=a&lot=of…
 */

import { PRIVATE_FILE_PREFIX } from "@/lib/storage/private-files";

/** Longer links are cut to this many characters, plus "…". */
export const LINK_LABEL_MAX = 45;

/** Stored files are named `<WhatsApp media id>-<original name>`. */
const MEDIA_ID_PREFIX = /^\d{6,}-/;

export function linkLabel(href: string): string {
  let url: URL | null = null;
  try {
    url = new URL(/^https?:\/\//i.test(href) ? href : `https://${href}`);
  } catch {
    url = null;
  }

  if (url && url.pathname.startsWith(PRIVATE_FILE_PREFIX)) {
    const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
    let name = last;
    try {
      name = decodeURIComponent(last);
    } catch {
      // keep the raw segment
    }
    name = name.replace(MEDIA_ID_PREFIX, "");
    if (name) return name;
  }

  const plain = href.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  return plain.length > LINK_LABEL_MAX ? `${plain.slice(0, LINK_LABEL_MAX)}…` : href;
}
