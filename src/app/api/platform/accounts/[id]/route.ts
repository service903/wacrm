import { NextResponse } from 'next/server';

import { cleanSwitches, isFeatureKey } from '@/lib/features/features';
import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import {
  AccountNotFoundError,
  confirmationMatches,
  deleteAccountCompletely,
} from '@/lib/accounts/delete-account';
import { supabaseServiceRole } from '@/lib/supabase/admin';
import { parseAccessUntil } from '@/lib/auth/account-access';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { DemoModeError, disableDemoWhatsApp, enableDemoWhatsApp } from '@/lib/whatsapp/demo-connection';

/**
 * DELETE /api/platform/accounts/:id - the operator permanently deletes a
 * customer account (data, files, member logins).
 *
 * Body: { confirmName: string } - must equal the account name.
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

/**
 * PATCH /api/platform/accounts/:id - the operator changes a customer
 * account's access (migration 064). Body, one of:
 *   { action: "pause", reason?: string }
 *   { action: "resume" }
 *   { accessUntil: "YYYY-MM-DD" | null }   // end date; null = no end date
 *   { plan: "starter" | "growth" }          // billing plan (migration 073)
 * The operator's own account can't be paused or given an end date.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requirePlatformAdmin();
    const { id } = await params;
    const db = supabaseServiceRole();

    const [{ data: account }, { data: mine }] = await Promise.all([
      db.from('accounts').select('id, name').eq('id', id).maybeSingle(),
      db.from('profiles').select('account_id').eq('user_id', me.userId).maybeSingle(),
    ]);
    if (!account) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    if (mine?.account_id === account.id) {
      return NextResponse.json({ error: "You can't pause or limit your own account." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      action?: unknown;
      reason?: unknown;
      accessUntil?: unknown;
      plan?: unknown;
    } | null;

    // { demo: true | false } - pretend WhatsApp for sales demos. Nothing
    // sent from a demo account ever reaches Meta.
    if (body && 'demo' in body) {
      const on = (body as { demo?: unknown }).demo;
      if (on !== true && on !== false) {
        return NextResponse.json({ error: 'Unknown demo setting.' }, { status: 400 });
      }
      try {
        if (on) await enableDemoWhatsApp(db, account.id);
        else await disableDemoWhatsApp(db, account.id);
      } catch (err) {
        if (err instanceof DemoModeError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        throw err;
      }
      console.info('[platform/accounts] demo mode', { by: me.email, account: account.name, on });
      return NextResponse.json({ success: true });
    }

    let update: Record<string, unknown>;
    if (body?.action === 'pause') {
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
      update = { suspended_at: new Date().toISOString(), suspended_reason: reason || null };
    } else if (body?.action === 'resume') {
      update = { suspended_at: null, suspended_reason: null };
    } else if (body && 'feature' in body) {
      // { feature, value: true | false | null } - null follows the plan.
      const b = body as { feature?: unknown; value?: unknown }
      if (!isFeatureKey(b.feature) || !(b.value === true || b.value === false || b.value === null)) {
        return NextResponse.json({ error: 'Unknown feature setting.' }, { status: 400 })
      }
      const { data: row } = await db.from('accounts').select('feature_overrides').eq('id', account.id).maybeSingle()
      const next = cleanSwitches(row?.feature_overrides)
      if (b.value === null) delete next[b.feature]
      else next[b.feature] = b.value
      update = { feature_overrides: next }
    } else if (body?.plan === 'starter' || body?.plan === 'growth') {
      update = { billing_plan: body.plan };
    } else if (body && 'accessUntil' in body) {
      const until = parseAccessUntil(body.accessUntil);
      if (until === undefined) {
        return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
      }
      update = { access_until: until };
    } else {
      return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
    }

    const { error } = await db.from('accounts').update(update).eq('id', account.id);
    if (error) throw new Error(error.message);
    console.info('[platform/accounts] access changed', { by: me.email, account: account.name, update });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    console.error('[platform/accounts] update failed:', err);
    return NextResponse.json(
      { error: 'Could not update the account. Has migration 064 been run in Supabase?' },
      { status: 500 },
    );
  }
}
