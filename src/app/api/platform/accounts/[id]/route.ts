import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import {
  AccountNotFoundError,
  confirmationMatches,
  deleteAccountCompletely,
} from '@/lib/accounts/delete-account';
import { supabaseServiceRole } from '@/lib/supabase/admin';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * DELETE /api/platform/accounts/:id — the operator permanently deletes a
 * customer account (data, files, member logins).
 *
 * Body: { confirmName: string } — must equal the account name.
 * The operator's own account can't be deleted here (use Settings instead),
 * so a slip on this page can never take down the business account.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requirePlatformAdmin();
    const { id } = await params;

    const limit = checkRateLimit(`platform-delete:${me.userId}`, RATE_LIMITS.accountDeletion);
    if (!limit.success) return rateLimitResponse(limit);

    const db = supabaseServiceRole();
    const [{ data: account }, { data: mine }] = await Promise.all([
      db.from('accounts').select('id, name').eq('id', id).maybeSingle(),
      db.from('profiles').select('account_id').eq('user_id', me.userId).maybeSingle(),
    ]);
    if (!account) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    if (mine?.account_id === account.id) {
      return NextResponse.json(
        { error: 'This is your own account. It can only be deleted from your Settings.' },
        { status: 400 },
      );
    }

    const body = (await request.json().catch(() => null)) as { confirmName?: unknown } | null;
    if (!confirmationMatches(body?.confirmName, account.name)) {
      return NextResponse.json(
        { error: 'Type the company name exactly as shown to confirm.' },
        { status: 400 },
      );
    }

    const result = await deleteAccountCompletely(db, account.id);
    console.info('[platform/accounts] deleted', {
      by: me.email,
      account: result.accountName,
      users: result.deletedUsers,
      files: result.deletedFiles,
      warnings: result.warnings,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (err instanceof AccountNotFoundError) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }
    console.error('[platform/accounts] delete failed:', err);
    return NextResponse.json({ error: 'Could not delete the account.' }, { status: 500 });
  }
}
