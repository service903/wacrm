import { NextResponse } from 'next/server';

import { cleanSwitches } from '@/lib/features/features';
import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import { supabaseServiceRole } from '@/lib/supabase/admin';
import { accessStateOf, type AccessState } from '@/lib/auth/account-access';
import { isDemoPhoneNumberId } from '@/lib/whatsapp/demo-whatsapp';

export interface PlatformAccountRow {
  id: string;
  name: string;
  createdAt: string;
  ownerName: string | null;
  ownerEmail: string | null;
  members: number;
  whatsappConnected: boolean;
  /** Pretend WhatsApp for sales demos: sends never reach Meta. */
  demoMode: boolean;
  isYours: boolean;
  /** Pause / end date (migration 064). */
  access: AccessState;
  accessUntil: string | null;
  suspendedReason: string | null;
  /** Starter or Growth (migration 073). */
  billingPlan: 'starter' | 'growth';
  /** Per customer feature switches (migration 094). */
  featureOverrides: Record<string, boolean>;
}

/**
 * GET /api/platform/accounts - every customer account, for the operator.
 * 404 for anyone who isn't a platform admin, so the page's existence isn't
 * revealed.
 */
export async function GET() {
  try {
    const me = await requirePlatformAdmin();
    const db = supabaseServiceRole();

    const [accountsRes, profilesRes, waRes] = await Promise.all([
      // `*` so the list still loads before migration 064 adds the access columns.
      db.from('accounts').select('*').order('created_at'),
      db.from('profiles').select('account_id, user_id, full_name, email'),
      db.from('whatsapp_config').select('account_id, status, phone_number_id'),
    ]);
    const failed = accountsRes.error || profilesRes.error || waRes.error;
    if (failed) throw new Error(failed.message);

    const profiles = profilesRes.data ?? [];
    const myAccountId = profiles.find((p) => p.user_id === me.userId)?.account_id ?? null;
    const connected = new Set(
      (waRes.data ?? []).filter((w) => w.status === 'connected').map((w) => w.account_id),
    );

    const demo = new Set(
      (waRes.data ?? [])
        .filter((w) => isDemoPhoneNumberId(w.phone_number_id as string))
        .map((w) => w.account_id),
    );

    const rows: PlatformAccountRow[] = (accountsRes.data ?? []).map((a) => {
      const members = profiles.filter((p) => p.account_id === a.id);
      const owner = profiles.find((p) => p.user_id === a.owner_user_id);
      return {
        id: a.id,
        name: a.name,
        createdAt: a.created_at,
        ownerName: owner?.full_name || null,
        ownerEmail: owner?.email || null,
        members: members.length,
        whatsappConnected: connected.has(a.id),
        demoMode: demo.has(a.id),
        isYours: a.id === myAccountId,
        access: accessStateOf(a),
        accessUntil: a.access_until ?? null,
        suspendedReason: a.suspended_reason ?? null,
        billingPlan: a.billing_plan === 'growth' ? 'growth' : 'starter',
        featureOverrides: cleanSwitches(a.feature_overrides),
      };
    });

    return NextResponse.json({ accounts: rows });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    console.error('[platform/accounts] list failed:', err);
    return NextResponse.json({ error: 'Could not load accounts.' }, { status: 500 });
  }
}
