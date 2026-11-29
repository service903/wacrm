/** Company (account) names: what invites, the sidebar and /platform show. */
export const COMPANY_NAME_MIN = 2;
export const COMPANY_NAME_MAX = 80;

/** Trim and collapse inner whitespace. */
export function normalizeCompanyName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export type CompanyNameError = 'tooShort' | 'tooLong' | null;

export function validateCompanyName(raw: string): CompanyNameError {
  const name = normalizeCompanyName(raw);
  if (name.length < COMPANY_NAME_MIN) return 'tooShort';
  if (name.length > COMPANY_NAME_MAX) return 'tooLong';
  return null;
}
