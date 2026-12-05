import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import { BILLING_PAYMENT_COLUMNS, extendAccess, type BillingPaymentRow } from '@/lib/billing/billing';
import { sendPushToAccount } from '@/lib/notifications/web-push';
import { supabaseServiceRole } from '@/lib/supabase/admin';

/**
 * PATCH /api/platform/billing/:id - the operator checks a payment
 * (migration 072). Body: { action: "approve" | "reject", note? }.
 * Approving moves the account's paid-until forward by the months paid.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requirePlatformAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { action?: unknown; note?: unknown } | null;
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const db = supabaseServiceRole();

    const { data } = await db.from('billing_payments').select(BILLING_PAYMENT_COLUMNS).eq('id', id).maybeSingle();
    const payment = data as BillingPaymentRow | null;
    if (!payment) return NextResponse.json({ error: 'Payment not found.' }, { status: 404 });
    if (payment.status !== 'pending') return NextResponse.json({ error: 'This payment was already checked.' }, { status: 400 });
    const now = new Date().toISOString();

    if (body?.action === 'reject') {
      await db
        .from('billing_payments')
        .update({ status: 'rejected', review_note: note, reviewed_at: now })
        .eq('id', id)
        .eq('status', 'pending');
      console.info('[platform/billing] rejected', { by: me.email, id });
      return NextResponse.json({ success: true });
    }
    if (body?.action !== 'approve') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    if (!payment.account_id) return NextResponse.json({ error: 'That account no longer exists.' }, { status: 400 });

    const { data: account } = await db
      .from('accounts')
      .select('id, access_until')
      .eq('id', payment.account_id)
      .maybeSingle();
    if (!account) return NextResponse.json({ error: 'That account no longer exists.' }, { status: 400 });

    // Claim the payment first so a double click can't extend twice.
    const period = extendAccess((account.access_until as string | null) ?? null, payment.months);
    const { data: claimed } = await db
      .from('billing_payments')
      .update({
        status: 'approved',
        review_note: note,
        reviewed_at: now,
        period_start: period.start,
        period_end: period.end,
      })
      .eq('id', id)
      .eq('status', 'pending')
      .select('id');
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: 'This payment was already checked.' }, { status: 400 });
    }
    const { error } = await db.from('accounts').update({ access_until: period.end }).eq('id', account.id);
    if (error) {
      // Put the payment back so it can be approved again.
      await db
        .from('billing_payments')
        .update({ status: 'pending', reviewed_at: null, period_start: null, period_end: null })
        .eq('id', id);
      throw new Error(error.message);
    }

    const until = new Date(period.end).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
    await sendPushToAccount(db, {
      accountId: account.id as string,
      payload: {
        title: 'Payment received, thank you',
        body: `Your Legalright CRM plan is paid until ${until}.`,
        url: '/settings?tab=billing',
        conversationId: '',
      },
    });
    console.info('[platform/billing] approved', { by: me.email, id, until: period.end });
    return NextResponse.json({ success: true, accessUntil: period.end });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    console.error('[platform/billing] review failed:', err);
    return NextResponse.json({ error: 'Could not update the payment.' }, { status: 500 });
  }
}
