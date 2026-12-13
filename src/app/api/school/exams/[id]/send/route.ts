// /api/school/exams/[id]/send - send the progress cards (admin+, migration 103).
// Body: { template: "name|language", send_email: boolean }. The 5 minute
// job does the sending.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasWhatsApp } from '@/lib/compliance/reminders'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const [name, language] = typeof b.template === 'string' ? b.template.split('|') : []
    if (!name) return NextResponse.json({ error: 'Choose an approved WhatsApp template.' }, { status: 400 })
    const db = supabaseAdmin()
    if (!(await hasWhatsApp(db, accountId))) return NextResponse.json({ error: 'Connect WhatsApp first.' }, { status: 400 })
    let q = db.from('message_templates').select('id, buttons').eq('account_id', accountId).eq('name', name).eq('status', 'APPROVED')
    if (language) q = q.eq('language', language)
    const { data: tpl } = await q.limit(1).maybeSingle()
    if (!tpl) return NextResponse.json({ error: 'That template is not approved yet.' }, { status: 400 })
    const buttons = (tpl as { buttons: { type?: string; url?: string }[] | null }).buttons ?? []
    if (!buttons.some((x) => String(x?.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(x?.url ?? ''))) {
      return NextResponse.json({ error: 'The template needs a "View progress card" link button. Use the suggested template.' }, { status: 400 })
    }
    const { data, error } = await db
      .from('exams')
      .update({ status: 'sending', template_name: name, template_language: language || null, send_email: b.send_email !== false, last_error: null, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('status', 'draft')
      .select('id')
      .maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not start sending.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'These results are already being sent.' }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
