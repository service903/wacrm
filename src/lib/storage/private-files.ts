/**
 * Private storage for files customers send us (migration 068).
 *
 * Objects live in the private `customer-files` bucket under
 * `account-<account_id>/...`. The app never stores a storage URL for
 * them. It stores `/api/files/<path>`, a CRM route that checks the
 * viewer is signed in to the owning account and then redirects to a
 * signed link that expires after a few minutes. So a copied link, or one
 * in a shared Google Sheet, is useless to anyone outside the business.
 */

export const PRIVATE_FILES_BUCKET = "customer-files";

/** Route prefix that serves private files. */
export const PRIVATE_FILE_PREFIX = "/api/files/";

/** How long the signed storage link behind a click stays valid. */
export const SIGNED_URL_SECONDS = 300;

/** The app-relative link stored for a private object path. */
export function privateFileUrl(path: string): string {
  return `${PRIVATE_FILE_PREFIX}${path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

/**
 * Turn the route's path segments back into an object path, or null when
 * they are unsafe (empty, `.`/`..`, or a slash smuggled inside one).
 */
export function objectPathFromSegments(segments: string[] | undefined): string | null {
  if (!segments || segments.length < 2) return null;
  const decoded: string[] = [];
  for (const raw of segments) {
    let s: string;
    try {
      s = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!s || s === "." || s === ".." || s.includes("/") || s.includes("\\")) return null;
    decoded.push(s);
  }
  return decoded.join("/");
}

/** True when the object belongs to this account's folder. */
export function pathBelongsToAccount(path: string, accountId: string): boolean {
  return path.split("/")[0] === `account-${accountId}`;
}

/** True for a stored link that points at a private file. */
export function isPrivateFileUrl(url: string): boolean {
  if (url.startsWith(PRIVATE_FILE_PREFIX)) return true;
  try {
    return new URL(url).pathname.startsWith(PRIVATE_FILE_PREFIX);
  } catch {
    return false;
  }
}

/** Only same-site relative paths are allowed as a post-login target. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return null;
  }
  return next;
}
