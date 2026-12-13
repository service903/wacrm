/**
 * Absence alerts (migration 104), server side. Rows are added by the
 * School page; the 5 minute job sends each parent a WhatsApp template.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { hasWhatsApp } from '@/lib/compliance/reminders'
import { isFeatureEnabled } from '@/lib/features/features'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { longDate } from './absence-template'
import { schoolName } from './results'

const SENDS_PER_RUN = 100

interface AlertRow {
  id: string
  account_id: string
  student_id: string
  absent_on: string
  template_name: string
  template_language: string | null
}

function variableCount(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

async function finish(db: SupabaseClient, id: string, status: 'sent' | 'failed' | 'skipped', error: string | null) {
  await db.from('absence_alerts').update({ status, error, sent_at: new Date().toISOString() }).eq('id', id)
}

/** The 5 minute job. Returns how many alerts were sent. */
export async function runAbsenceAlerts(db: SupabaseClient): Promise<number> {
  const { data, error } = await db
    .from('absence_alerts')
    .select('id, account_id, student_id, absent_on, template_name, template_language')
    .is('status', null)
    .order('created_at')
    .limit(SENDS_PER_RUN)
  if (error) return 0 // migration 104 not run yet
  const rows = (data ?? []) as AlertRow[]
  const accountOk = new Map<string, string | null>() // account → school name, or null when it may not send
  const templates = new Map<string, { body_text: string; language: string | null } | null>()
  let sent = 0
  for (const a of rows) {
    const { data: claimed } = await db.from('absence_alerts').update({ status: 'sending' }).eq('id', a.id).is('status', null).select('id').maybeSingle()
    if (!claimed) continue
    if (!accountOk.has(a.account_id)) {
      const ok =
        !isBlocked(await getAccountAccessState(db, a.account_id)) &&
        (await isFeatureEnabled(db, a.account_id, 'school')) &&
        (await hasWhatsApp(db, a.account_id))
      accountOk.set(a.account_id, ok ? await schoolName(db, a.account_id) : null)
    }
    const school = accountOk.get(a.account_id)
    if (school === null || school === undefined) {
      await finish(db, a.id, 'failed', 'WhatsApp is not connected or school tools are off.')
      continue
    }
    const key = `${a.account_id}|${a.template_name}|${a.template_language ?? ''}`
    if (!templates.has(key)) {
      let q = db.from('message_templates').select('body_text, language').eq('account_id', a.account_id).eq('name', a.template_name).eq('status', 'APPROVED')
      if (a.template_language) q = q.eq('language', a.template_language)
      const { data: tpl } = await q.limit(1).maybeSingle()
      templates.set(key, (tpl as { body_text: string; language: string | null } | null) ?? null)
    }
    const tpl = templates.get(key)
    if (!tpl) {
      await finish(db, a.id, 'failed', `The template "${a.template_name}" is not approved.`)
      continue
    }
    const { data: st } = await db.from('students').select('name, contact_id').eq('id', a.student_id).maybeSingle()
    const student = st as { name: string; contact_id: string | null } | null
    if (!student?.contact_id) {
      await finish(db, a.id, 'skipped', 'No parent is linked to this student.')
      continue
    }
    const { data: c } = await db.from('contacts').select('name, phone, whatsapp_phone').eq('id', student.contact_id).maybeSingle()
    const parent = c as { name: string | null; phone: string | null; whatsapp_phone: string | null } | null
    const e164 = normalizeStorePhone(parent?.whatsapp_phone || parent?.phone || '', '91')
    if (!e164) {
      await finish(db, a.id, 'skipped', 'The parent has no WhatsApp number.')
      continue
    }
    try {
      const { conversationId } = await resolveConversationByPhone(db, a.account_id, e164, parent?.name ?? null)
      const first = (parent?.name ?? '').trim().split(/\s+/)[0] || 'Parent'
      const order = [first, student.name, school, longDate(a.absent_on)]
      const body = Array.from({ length: variableCount(tpl.body_text) }, (_, i) => cleanTemplateValue(order[i] ?? school))
      await sendMessageToConversation(db, a.account_id, {
        conversationId,
        messageType: 'template',
        templateName: a.template_name,
        templateLanguage: a.template_language || tpl.language || 'en',
        templateParams: body,
        templateMessageParams: { body },
      })
      await finish(db, a.id, 'sent', null)
      sent++
    } catch (err) {
      await finish(db, a.id, 'failed', (err instanceof Error ? err.message : String(err)).slice(0, 300))
    }
  }
  return sent
}
