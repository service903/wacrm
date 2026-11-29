import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  confirmationMatches,
  deleteAccountCompletely,
} from '@/lib/accounts/delete-account';
import { supabaseServiceRole } from '@/lib/supabase/admin';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * POST /api/account/delete — the account OWNER permanently deletes their
 * company account: all data, uploaded files and every member's login.
 *
 * Body: { confirmName: string } — must equal the account name.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('owner');

    const limit = checkRateLimit(`account-delete:${ctx.userId}`, RATE_LIMITS.accountDeletion);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as { confirmName?: unknown } | null;
    if (!confirmationMatches(body?.confirmName, ctx.account.name)) {
      return NextResponse.json(
        { error: 'Type the company name exactly as shown to confirm.' },
        { status: 400 },
      );
    }

    const result = await deleteAccountCompletely(supabaseServiceRole(), ctx.accountId);
    if (result.warnings.length > 0) {
      console.warn('[account/delete] completed with warnings:', result.warnings);
    }
    return NextResponse.json({ success: true, deletedUsers: result.deletedUsers });
  } catch (err) {
    if (err instanceof Error && 'status' in err) return toErrorResponse(err);
    console.error('[account/delete] failed:', err);
    return NextResponse.json({ error: 'Could not delete the account.' }, { status: 500 });
  }
}
