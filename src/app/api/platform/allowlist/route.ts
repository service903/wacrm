import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';
import { supabaseServiceRole } from '@/lib/supabase/admin';

/**
 * /api/platform/allowlist - emails allowed to sign up while sign-up is
 * invite-only (migration 060). Operator only; 404 for everyone else.
 *
 *   GET    - the list, newest first
 *   POST   - { email, note? } approve an email
 *   DELETE - { email } remove an approval that hasn't been used
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function GET() {
  try {
    await requirePlatformAdmin();
    const { data, error } = await supabaseServiceRole()
      .from('signup_allowlist')
      .select('email, note, created_at, used_at')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({ entries: data ?? [] });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/allowlist] list failed:', err);
    return NextResponse.json({ error: 'Could not load the approved emails.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const me = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as { email?: unknown; note?: unknown } | null;
    const email = normalizeEmail(body?.email);
    if (!email) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) || null : null;

    const { error } = await supabaseServiceRole()
      .from('signup_allowlist')
      .upsert({ email, note }, { onConflict: 'email' });
    if (error) throw new Error(error.message);
    console.info('[platform/allowlist] approved', { by: me.email, email });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/allowlist] add failed:', err);
    return NextResponse.json({ error: 'Could not approve the email.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const me = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
    const email = normalizeEmail(body?.email);
    if (!email) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });

    const { error } = await supabaseServiceRole().from('signup_allowlist').delete().eq('email', email);
    if (error) throw new Error(error.message);
    console.info('[platform/allowlist] removed', { by: me.email, email });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound();
    console.error('[platform/allowlist] remove failed:', err);
    return NextResponse.json({ error: 'Could not remove the email.' }, { status: 500 });
  }
}
