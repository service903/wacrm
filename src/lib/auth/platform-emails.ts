// Who is a platform operator. Pure, so the middleware can use it too.

export function platformAdminEmails(raw = process.env.PLATFORM_ADMIN_EMAILS): string[] {
  return (raw ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformAdminEmail(
  email: string | null | undefined,
  confirmed: boolean,
  allow: string[] = platformAdminEmails(),
): boolean {
  if (!email || !confirmed) return false;
  return allow.includes(email.trim().toLowerCase());
}
