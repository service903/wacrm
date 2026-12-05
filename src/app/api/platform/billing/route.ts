import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import { BILLING_PAYMENT_COLUMNS, UPI_ID_RE } from '@/lib/billing/billing';
import { supabaseServiceRole } from '@/lib/supabase/admin';

/**
 * /api/platform/billing - CRM fee by UPI (migration 072, operator only).
 *
 *   GET   - { price, priceGrowth, upiId, payee, pending: [...], recent: [...] }
 *   PATCH - { price: rupees | null, priceGrowth: rupees | null, upiId, payee };
 *           price (Starter) null switches billing off
 */

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function GET() {
  try {
    await requirePlatformAdmin();
    const db = supabaseServiceRole();
    const [{ data: settings }, { data: pending }, { data: recent }] = await Promise.all([
      db.from('platform_settings').select('*').maybeSingle(),
      db
        .from('billing_payments')
        .select(BILLING_PAYMENT_COLUMNS)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(100),
      db
        .from('billing_payments')
        .select(BILLING_PAYMENT_COLUMNS)
        .neq('status', 'pending')
        .order('reviewed_at', { ascending: false })
        .limit(30),
    ]);
    return NextResponse.json({
      price: settings?.billing_price ?? null,
      priceGrowth: settings?.billing_price_growth ?? null,
      upiId: settings?.billing_upi_id ?? '',
      payee: settings?.billing_payee ?? '',
      pending: pending ?? [],
      recent: recent ?? [],
    });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/billing] load failed:', err);
    return NextResponse.json({ error: 'Could not load billing. Has migration 072 been run in Supabase?' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const me = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as {
      price?: unknown;
      priceGrowth?: unknown;
      upiId?: unknown;
      payee?: unknown;
    } | null;

    let price: number | null = null;
    if (body?.price !== null && body?.price !== undefined && body?.price !== '') {
      const rupees = Number(body.price);
      if (!Number.isFinite(rupees) || rupees < 1 || rupees > 1_000_000) {
        return NextResponse.json({ error: 'Enter a monthly price from ₹1 to ₹10,00,000, or leave it empty.' }, { status: 400 });
      }
      price = Math.round(rupees * 100);
    }
    let priceGrowth: number | null = null;
    if (body?.priceGrowth !== null && body?.priceGrowth !== undefined && body?.priceGrowth !== '') {
      const rupees = Number(body.priceGrowth);
      if (!Number.isFinite(rupees) || rupees < 1 || rupees > 1_000_000) {
        return NextResponse.json({ error: 'Enter a Growth price from ₹1 to ₹10,00,000, or leave it empty.' }, { status: 400 });
      }
      priceGrowth = Math.round(rupees * 100);
    }
    const upiId = typeof body?.upiId === 'string' ? body.upiId.trim() : '';
    if (upiId && !UPI_ID_RE.test(upiId)) {
      return NextResponse.json({ error: 'Enter a UPI ID like name@okhdfcbank.' }, { status: 400 });
    }
    if (price !== null && !upiId) {
      return NextResponse.json({ error: 'Add the UPI ID customers should pay to.' }, { status: 400 });
    }
    const payee = typeof body?.payee === 'string' ? body.payee.trim().slice(0, 60) : '';

    const { error } = await supabaseServiceRole()
      .from('platform_settings')
      .update({
        billing_price: price,
        billing_price_growth: priceGrowth,
        billing_upi_id: upiId || null,
        billing_payee: payee || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', true);
    if (error) throw new Error(error.message);
    console.info('[platform/billing] settings changed', { by: me.email, price });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/billing] save failed:', err);
    return NextResponse.json({ error: 'Could not save. Has migration 072 been run in Supabase?' }, { status: 500 });
  }
}
