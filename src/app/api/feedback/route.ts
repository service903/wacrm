import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { platformAdminEmails } from '@/lib/auth/platform'
import { ASK_AGAIN_DAYS, parseAnswer, shouldAsk, type FeedbackState } from '@/lib/feedback/feedback'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { supabaseServiceRole } from '@/lib/supabase/admin'
import { isDemoPhoneNumberId } from '@/lib/whatsapp/demo-whatsapp'

/**
 * Feedback about the app from an account's owner.
 *   GET  - { ask } whether to show the box now
 *   POST - { action: 'later' } or { action: 'send', rating, ease, ... }
 */

async function load() {
  const ctx = await getCurrentAccount()
  // Only the owner is asked, and never the operator of this service.
  if (ctx.role !== 'owner' || ctx.access.isPlatformAdmin) return null
  const db = supabaseServiceRole()
  const [account, row, wa] = await Promise.all([
    db.from('accounts').select('created_at').eq('id', ctx.accountId).maybeSingle(),
    db.from('app_feedback').select('submitted_at, later_count, ask_after').eq('account_id', ctx.accountId).maybeSingle(),
    db.from('whatsapp_config').select('phone_number_id').eq('account_id', ctx.accountId),
  ])
  if (account.error || row.error || !account.data) return null
  // Demo companies are shown to prospects: no pop-ups there.
  if ((wa.data ?? []).some((w) => isDemoPhoneNumberId(w.phone_number_id as string))) return null
  return { ctx, db, createdAt: account.data.created_at as string, row: row.data as FeedbackState | null }
}

export async function GET() {
  try {
    const found = await load()
    return NextResponse.json({ ask: found ? shouldAsk(found.createdAt, found.row) : false })
  } catch {
    // Signed out, paused or expired: simply do not ask.
    return NextResponse.json({ ask: false })
  }
}

export async function POST(request: Request) {
  try {
    const found = await load()
    if (!found || found.row?.submitted_at) return NextResponse.json({ ok: true })
    const { ctx, db, row } = found
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null
    const base = { account_id: ctx.accountId, user_id: ctx.userId }

    if (body?.action === 'later') {
      const { error } = await db.from('app_feedback').upsert(
        {
          ...base,
          later_count: (row?.later_count ?? 0) + 1,
          ask_after: new Date(Date.now() + ASK_AGAIN_DAYS * 86_400_000).toISOString(),
        },
        { onConflict: 'account_id' },
      )
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true })
    }

    const answer = parseAnswer(body)
    if (!answer) return NextResponse.json({ error: 'Please answer the first three questions.' }, { status: 400 })
    const { error } = await db
      .from('app_feedback')
      .upsert({ ...base, ...answer, submitted_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) throw new Error(error.message)

    await tellOperator(`${ctx.account.name} rated Chatzi ${answer.rating} out of 5`)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[feedback] save failed:', err)
    return NextResponse.json({ error: 'Could not save your feedback. Please try again.' }, { status: 500 })
  }
}

/** A notification for the operator. Never blocks saving the answer. */
async function tellOperator(title: string) {
  try {
    const emails = platformAdminEmails()
    if (!emails.length) return
    const db = supabaseServiceRole()
    const { data } = await db.from('profiles').select('user_id, account_id, email').in('email', emails)
    for (const p of data ?? []) {
      const payload = { title: title.slice(0, 250), body: 'Open the Customers page to read the feedback.' }
      await db.from('notifications').insert({
        account_id: p.account_id,
        user_id: p.user_id,
        type: 'app_feedback',
        ...payload,
      })
      await sendPushToAccount(db, {
        accountId: p.account_id as string,
        userId: p.user_id as string,
        payload: { ...payload, url: '/platform', conversationId: 'app-feedback' },
      })
    }
  } catch (err) {
    console.error('[feedback] could not tell the operator:', err)
  }
}
