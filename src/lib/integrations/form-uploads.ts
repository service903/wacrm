/**
 * Uploads from a submitted WhatsApp form, as sent with `form.submitted`.
 *
 * Files customers upload live in private storage, and the CRM link to
 * one opens only for signed-in team members. So the Google Sheet script
 * can copy each file into the sheet owner's Drive, every upload also
 * carries a short-lived signed download link. The link goes only to the
 * account's own webhook endpoints and expires after an hour.
 */

import {
  PRIVATE_FILES_BUCKET,
  PRIVATE_FILE_PREFIX,
  objectPathFromSegments,
  pathBelongsToAccount,
} from "@/lib/storage/private-files";

/** How long the download link in the payload stays valid. */
export const UPLOAD_LINK_SECONDS = 60 * 60;

export interface FormUploadForSheet {
  /** The form question the file answered, e.g. "Passport copy". */
  question: string;
  file_name: string | null;
  mime_type: string | null;
  /** "failed" when the file never reached storage. */
  status: "saved" | "failed";
  /** Link that opens the file for signed-in CRM users. */
  crm_link: string | null;
  /** Signed link anyone can download from until it expires. */
  download_url: string | null;
}

interface StorageLike {
  from(bucket: string): {
    createSignedUrl(
      path: string,
      expiresIn: number,
    ): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
  };
}

/**
 * The private storage path behind a CRM file link, or null when the link
 * is not a private file of this account.
 */
export function privateObjectPath(url: string | null, accountId: string): string | null {
  if (!url) return null;
  let pathname: string;
  try {
    pathname = new URL(url, "https://crm.invalid").pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith(PRIVATE_FILE_PREFIX)) return null;
  const path = objectPathFromSegments(pathname.slice(PRIVATE_FILE_PREFIX.length).split("/"));
  return path && pathBelongsToAccount(path, accountId) ? path : null;
}

/** Never throws: a file without a download link keeps its CRM link. */
export async function buildFormUploads(
  storage: StorageLike,
  accountId: string,
  files: Array<{ label: string; fileName: string | null; mimeType: string | null; url: string | null }>,
): Promise<FormUploadForSheet[]> {
  return Promise.all(
    files.map(async (f) => {
      let downloadUrl: string | null = null;
      const path = privateObjectPath(f.url, accountId);
      if (path) {
        try {
          const { data, error } = await storage
            .from(PRIVATE_FILES_BUCKET)
            .createSignedUrl(path, UPLOAD_LINK_SECONDS);
          if (!error && data?.signedUrl) downloadUrl = data.signedUrl;
        } catch {
          // keep the CRM link only
        }
      }
      return {
        question: f.label,
        file_name: f.fileName,
        mime_type: f.mimeType,
        status: f.url ? "saved" : "failed",
        crm_link: f.url,
        download_url: downloadUrl,
      } satisfies FormUploadForSheet;
    }),
  );
}
