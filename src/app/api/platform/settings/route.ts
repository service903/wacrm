import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import { supabaseServiceRole } from '@/lib/supabase/admin';

/**
 * /api/platform/settings — platform-wide sign-up settings (operator only).
 *
 *   GET   — { inviteOnly, defaultTrialDays }
 *   PATCH — { defaultTrialDays: 1–365 | null } trial length for NEW
 *           accounts (migration 064); null = new accounts have no end date
 *
 * Invite-only sign-up is reported but not switchable here on purpose:
 * turning it off would let anyone create an account.
 */

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function GET() {
  try {
    await requirePlatformAdmin();
    const { data, error } = await supabaseServiceRole().from('platform_settings').select('*').maybeSingle();
    if (error) throw new Error(error.message);
    return NextResponse.json({
      inviteOnly: data?.invite_only_signup ?? true,
      defaultTrialDays: data?.default_trial_days ?? null,
    });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/settings] load failed:', err);
    return NextResponse.json({ error: 'Could not load the settings.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const me = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as { defaultTrialDays?: unknown } | null;
    const raw = body?.defaultTrialDays;
    let days: number | null;
    if (raw === null) {
      days = null;
    } else if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 365) {
      days = raw;
    } else {
      return NextResponse.json({ error: 'Trial length must be 1 to 365 days, or empty.' }, { status: 400 });
    }

    const { error } = await supabaseServiceRole()
      .from('platform_settings')
      .update({ default_trial_days: days, updated_at: new Date().toISOString() })
      .eq('id', true);
    if (error) throw new Error(error.message);
    console.info('[platform/settings] trial length changed', { by: me.email, days });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/settings] save failed:', err);
    return NextResponse.json(
      { error: 'Could not save. Has migration 064 been run in Supabase?' },
      { status: 500 },
    );
  }
}
