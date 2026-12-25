// Pictures on quotation and invoice lines. They sit in the public
// chat-media bucket, under this account's own folder. Pure.

export const LINE_IMAGE_BUCKET = 'chat-media'
export const LINE_IMAGE_FOLDER = 'documents'
export const LINE_DESCRIPTION_MAX = 2000
/** Larger pictures are left off the PDF. The form shrinks them well below this. */
export const LINE_IMAGE_MAX_BYTES = 1024 * 1024

/** account-<id>/documents/<file>.jpg, and nothing that climbs out of it. */
export function isLineImagePath(path: string): boolean {
  return /^account-[0-9a-f-]+\/documents\/[A-Za-z0-9_-]+\.(jpg|jpeg|png)$/i.test(path)
}

/** A document may only show pictures from its own account. */
export function ownsLineImage(path: string | undefined, accountId: string): path is string {
  return Boolean(path) && isLineImagePath(path!) && path!.startsWith(`account-${accountId}/`)
}
