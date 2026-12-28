// /api/web-forms/[token]   PUBLIC, no login (migration 133)
//   GET   the form's questions
//   POST  { name, phone, values, files, website }   saves an answer.
//         `website` is a hidden honeypot field people never fill in.

import { NextResponse } from 'next/server'

import { loadWebForm } from '@/lib/forms/web-server'
import { checkWebAnswers } from '@/lib/forms/web'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { privateFileUrl } from '@/lib/storage/private-files'
import { normalizeStorePhone } from '@/lib/stores/orders'
import { matchAnswersToCustomFields } from '@/lib/whatsapp/forms'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ token: string }> }
const gone = () => NextResponse.json({ error: 'This form is not available.' }, { status: 404 })
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '')

export async function GET(request: Request, { params }: Params) {
  const limit = checkRateLimit(`webform-get:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const page = await loadWebForm((await params).token)
  if (!page) return gone()
  const { form, business } = page
  const d = form.definition
  // Only what the page shows: no custom field ids or chat messages.
  return NextResponse.json(
    {
      name: form.name,
      business,
      intro: d.intro ?? '',
      showHeader: d.showHeader !== false,
      submitLabel: d.submitLabel,
      pages: d.pages.map((p) => ({ title: p.title, fields: p.fields.map(({ customFieldId: _hidden, ...f }) => f) })),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(request: Request, { params }: Params) {
  const limit = checkRateLimit(`webform-post:${getClientIp(request)}`, { limit: 6, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const page = await loadWebForm((await params).token)
  if (!page) return gone()
  const { db, form } = page
  const accountId = form.account_id

  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
  if (clean(b.website, 200)) return NextResponse.json({ ok: true, message: '' }) // honeypot
  const name = clean(b.name, 120)
  const phone = normalizeStorePhone(clean(b.phone, 30), '91')
  if (!name) return NextResponse.json({ error: 'Please enter your name.', key: '_name' }, { status: 400 })
  if (!phone) return NextResponse.json({ error: 'Please enter a valid WhatsApp number.', key: '_phone' }, { status: 400 })
  const checked = checkWebAnswers(form.definition, (b.values ?? {}) as Record<string, unknown>, (b.files ?? {}) as Record<string, unknown>, accountId)
  if ('error' in checked) return NextResponse.json(checked, { status: 400 })

  let contactId: string
  let conversationId: string
  try {
    ;({ contactId, conversationId } = await resolveConversationByPhone(db, accountId, phone, name))
  } catch (err) {
    console.error('[web-forms] contact not created:', err)
    return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500 })
  }

  const { error } = await db.from('form_responses').insert({
    account_id: accountId,
    contact_id: contactId,
    conversation_id: conversationId,
    form_name: form.name,
    source: 'web',
    answers: [{ key: '_name', label: 'Name', value: name }, { key: '_phone', label: 'WhatsApp number', value: phone }, ...checked.answers],
    files: checked.files.map((f) => ({ key: f.key, label: f.label, file_name: f.name, mime_type: null, url: privateFileUrl(f.path) })),
  })
  if (error) {
    console.error('[web-forms] saving response failed:', error)
    return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500 })
  }

  // Anyone can type any number here, so a web answer only fills custom
  // fields that are still empty; it never replaces what is on file.
  try {
    const links: Record<string, string> = {}
    for (const p of form.definition.pages) for (const f of p.fields) if (f.customFieldId) links[f.key] = f.customFieldId
    const { data: fields } = await db.from('custom_fields').select('id, field_name').eq('account_id', accountId)
    const own = (fields ?? []) as { id: string; field_name: string }[]
    const matches = [
      ...checked.answers.filter((a) => links[a.key] && own.some((f) => f.id === links[a.key])).map((a) => ({ customFieldId: links[a.key], value: a.value })),
      ...matchAnswersToCustomFields(checked.answers.filter((a) => !links[a.key]), own),
    ]
    if (matches.length) {
      await db.from('contact_custom_values').upsert(
        matches.map((m) => ({ contact_id: contactId, custom_field_id: m.customFieldId, value: m.value })),
        { onConflict: 'contact_id,custom_field_id', ignoreDuplicates: true },
      )
    }

    const { data: people } = await db.from('profiles').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
    const notice = { title: `Form filled: ${form.name}`.slice(0, 250), body: `${name} sent the form from the web.` }
    for (const p of (people ?? []) as { user_id: string }[]) {
      await db.from('notifications').insert({ account_id: accountId, user_id: p.user_id, type: 'form_submitted', contact_id: contactId, ...notice })
      await sendPushToAccount(db, { accountId, userId: p.user_id, payload: { ...notice, url: '/notifications', conversationId: 'web-form' } })
    }
  } catch (err) {
    console.error('[web-forms] follow up failed:', err)
  }

  const message = (form.definition.thankYouMessage ?? '')
    .replace(/\{\{\s*name\s*\}\}/g, () => name)
    .replace(/\{\{\s*form\s*\}\}/g, () => form.name)
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/\*/g, '')
  return NextResponse.json({ ok: true, message })
}
