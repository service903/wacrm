import { NextResponse } from 'next/server'

import { findOrCreateContact } from '@/lib/api/v1/contacts'
import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import { findExistingContact } from '@/lib/contacts/dedupe'
import { windowOpen } from '@/lib/forms/send-audience'
import { INVITE_TEMPLATE_NAME, inboxInviteText, inviteNumber, inviteParams } from '@/lib/platform/invite'
import { supabaseServiceRole } from '@/lib/supabase/admin'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

/**
 * Send a sign-up invite from the operator's own Chatzi inbox.
 *   GET  ?email=                - what is already known, for the form
 *   POST { email, name, phone } - send it
 * Operator only; 404 for everyone else.
 */

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status })
}

async function operator() {
  const me = await requirePlatformAdmin()
  const db = supabaseServiceRole()
  const { data, error } = await db.from('profiles').select('account_id').eq('user_id', me.userId).maybeSingle()
  if (error || !data?.account_id) throw new Error('No account for the operator.')
  return { me, db, accountId: data.account_id as string }
}

type Op = Awaited<ReturnType<typeof operator>>

async function setup({ db, accountId }: Op) {
  const [settings, template] = await Promise.all([
    db.from('platform_settings').select('default_trial_days').maybeSingle(),
    db.from('message_templates').select('status, language').eq('account_id', accountId).eq('name', INVITE_TEMPLATE_NAME).limit(1),
  ])
  return {
    days: (settings.data?.default_trial_days as number | null) ?? null,
    templateStatus: (template.data?.[0]?.status as string | undefined) ?? null,
    templateLanguage: (template.data?.[0]?.language as string | undefined) ?? 'en',
  }
}

export async function GET(request: Request) {
  try {
    const op = await operator()
    const email = new URL(request.url).searchParams.get('email')?.trim().toLowerCase() ?? ''
    const { days, templateStatus } = await setup(op)
    const { data } = email
      ? await op.db.from('contacts').select('name, phone').eq('account_id', op.accountId).ilike('email', email.replace(/[%_\\]/g, '\\$&')).limit(1)
      : { data: null }
    return NextResponse.json({ name: data?.[0]?.name ?? '', phone: data?.[0]?.phone ?? '', days, templateStatus })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return fail('Not found', 404)
    console.error('[platform/invite-whatsapp] load failed:', err)
    return fail('Could not load the invite.', 500)
  }
}

export async function POST(request: Request) {
  try {
    const op = await operator()
    const body = (await request.json().catch(() => null)) as { email?: unknown; name?: unknown; phone?: unknown } | null
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 100) : ''
    const phone = inviteNumber(typeof body?.phone === 'string' ? body.phone : '')
    if (!phone) return fail('Enter the mobile number with its country code.')

    const { data: approved } = await op.db.from('signup_allowlist').select('email').eq('email', email).maybeSingle()
    if (!approved) return fail('Approve this email first.')

    const { days, templateStatus, templateLanguage } = await setup(op)
    if (!days) return fail('Set the free trial days first, then send the invite.')

    const existing = await findExistingContact(op.db, op.accountId, phone)
    const contactId = existing
      ? existing.id
      : (await findOrCreateContact(op.db, op.accountId, op.me.userId, { phone, name: name || undefined, email })).id
    const conversation = await findOrCreateConversationRow(op.db, op.accountId, contactId, op.me.userId)
    const { data: chat } = await op.db.from('conversations').select('last_inbound_at').eq('id', conversation.id).maybeSingle()

    const origin = new URL(request.url).origin
    const params = inviteParams(name || existing?.name || '', days, origin, email)
    const open = windowOpen((chat as { last_inbound_at?: string | null } | null)?.last_inbound_at)
    if (!open && templateStatus !== 'APPROVED') {
      return fail('This person has not messaged you in 24 hours, so Meta must approve the invite template first.')
    }

    await sendMessageToConversation(op.db, op.accountId, {
      conversationId: conversation.id,
      senderId: op.me.userId,
      ...(open
        ? { messageType: 'text', contentText: inboxInviteText(params) }
        : {
            messageType: 'template',
            templateName: INVITE_TEMPLATE_NAME,
            templateLanguage,
            templateParams: params,
            templateMessageParams: { body: params },
          }),
    })
    return NextResponse.json({ sentAs: open ? 'message' : 'template', conversationId: conversation.id })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return fail('Not found', 404)
    console.error('[platform/invite-whatsapp] send failed:', err)
    return fail(err instanceof Error ? err.message.slice(0, 300) : 'Could not send the invite.', 502)
  }
}
