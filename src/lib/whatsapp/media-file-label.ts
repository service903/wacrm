/**
 * A readable file name for a header media link, so people see
 * "brochure.pdf" instead of a long storage URL. Uploads are stored as
 * `<timestamp>-<name>.<ext>`, so the timestamp prefix is dropped.
 */
export function mediaFileLabel(url: string | null | undefined): string {
  const value = (url ?? '').trim();
  if (!value) return '';
  let path = value;
  try {
    path = new URL(value).pathname;
  } catch {
    // Not a full URL: use the text as it is.
  }
  const last = path.split('/').filter(Boolean).pop() ?? value;
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // Keep the raw segment when it is not valid percent encoding.
  }
  return name.replace(/^\d{10,}-/, '');
}
