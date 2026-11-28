/**
 * Translate a Supabase sign-up error into the message key to show.
 *
 * With invite-only sign-up (migration 060) a refused sign-up is raised
 * by a database trigger, which Supabase Auth surfaces only as the
 * generic "Database error saving new user". Map that to a clear
 * explanation instead of a message that looks like an outage.
 */
export type SignupErrorKey = 'inviteOnlyError' | 'inviteExpiredError' | null;

export function signupErrorKey(
  message: string | null | undefined,
  hasInviteToken: boolean,
): SignupErrorKey {
  if (!message) return null;
  const refused =
    /database error saving new user/i.test(message) ||
    /invitation only/i.test(message);
  if (!refused) return null;
  return hasInviteToken ? 'inviteExpiredError' : 'inviteOnlyError';
}
