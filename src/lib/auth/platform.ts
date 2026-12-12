import { createClient } from '@/lib/supabase/server';

/**
 * Platform operator ("super admin") access - the person running Legalright
 * CRM as a service, above every customer account.
 *
 * Granted only by the PLATFORM_ADMIN_EMAILS environment variable
 * (comma-separated). Unset or empty = nobody, so a fresh deployment has no
 * operator pages at all. The address must also be confirmed, so a sign-up
 * with someone else's unverified email can never qualify.
 */

export class NotPlatformAdminError extends Error {
  constructor() {
    super('Not found');
    this.name = 'NotPlatformAdminError';
  }
}

export { platformAdminEmails, isPlatformAdminEmail } from './platform-emails';
import { isPlatformAdminEmail } from './platform-emails';

export async function requirePlatformAdmin(): Promise<{ userId: string; email: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const confirmed = Boolean(user?.email_confirmed_at || user?.confirmed_at);
  if (!user || !isPlatformAdminEmail(user.email, confirmed)) {
    throw new NotPlatformAdminError();
  }
  return { userId: user.id, email: user.email!.toLowerCase() };
}
