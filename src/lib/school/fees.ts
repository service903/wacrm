/**
 * Fee schedules (migration 105), server side. On each term's bill date
 * the 5 minute job raises an invoice per student, addressed to the
 * parent, and sends the parent a fee notice with a pay button. The
 * existing payment reminders follow up after the due date.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { hasWhatsApp } from '@/lib/compliance/reminders'
import { isFeatureEnabled } from '@/lib/features/features'
import { formatAmount, indiaDate } from '@/lib/invoices/gst'
import { issueInvoice, loadInvoiceSettings } from '@/lib/invoices/issue'
import { ensurePayToken, isPoliteHour } from '@/lib/invoices/reminders'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { longDate } from './absence-template'
import { termLines, type FeeItem, type FeePlanInput } from './fee-plan'
import { schoolName } from './results'
import { classLabel } from './students'

/** Invoices per 5 minute run (each makes a PDF). */
const INVOICES_PER_RUN = 25

export interface FeePlanRow {
  id: string
  account_id: string
  name: string
  class_names: string[]
  bus_only: boolean
  items: FeeItem[]
  active: boolean
  notice_template_name: string | null
  notice_template_language: string | null
}

export interface FeeTermRow {
  id: string
  account_id: string
  plan_id: string
  position: number
  label: string
  percent: number
  issue_on: string
  due_on: string
  done_at: string | null
  last_error: string | null
}

interface StudentLite {
  id: string
  name: string
  class_name: string
  section: string
  bus_route: string
  contact_id: string | null
}

/** Active students this plan bills, with a parent to bill. */
export async function planStudents(db: SupabaseClient, plan: Pick<FeePlanRow, 'account_id' | 'class_names' | 'bus_only'>): Promise<StudentLite[]> {
  const out: StudentLite[] = []
  for (let from = 0; ; from += 1000) {
    let q = db
      .from('students')
      .select('id, name, class_name, section, bus_route, contact_id')
      .eq('account_id', plan.account_id)
      .eq('status', 'active')
      .order('id')
      .range(from, from + 999)
    if (plan.class_names.length) q = q.in('class_name', plan.class_names)
    if (plan.bus_only) q = q.neq('bus_route', '')
    const { data } = await q
    const rows = (data ?? []) as StudentLite[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

/** Saves a plan and its terms. Terms already billed keep their dates and share. */
export async function savePlan(db: SupabaseClient, accountId: string, input: FeePlanInput, id: string | null): Promise<{ id: string } | { error: string }> {
  const now = new Date().toISOString()
  const fields = {
    name: input.name,
    class_names: input.class_names,
    bus_only: input.bus_only,
    items: input.items,
    active: input.active,
    notice_template_name: input.notice_template_name,
    notice_template_language: input.notice_template_language,
    updated_at: now,
  }
  let planId = id
  if (planId) {
    const { data, error } = await db.from('fee_plans').update(fields).eq('id', planId).eq('account_id', accountId).select('id').maybeSingle()
    if (error) return { error: 'Could not save.' }
    if (!data) return { error: 'Not found' }
  } else {
    const { data, error } = await db.from('fee_plans').insert({ ...fields, account_id: accountId }).select('id').single()
    if (error || !data) return { error: 'Could not save. Has migration 105 been run in Supabase?' }
    planId = (data as { id: string }).id
  }

  const { data: existing } = await db.from('fee_terms').select('id, done_at').eq('plan_id', planId)
  const old = new Map(((existing ?? []) as { id: string; done_at: string | null }[]).map((t) => [t.id, t]))
  const started = new Set<string>()
  if (old.size) {
    const { data: billed } = await db.from('fee_invoices').select('term_id').in('term_id', [...old.keys()]).limit(5000)
    for (const r of (billed ?? []) as { term_id: string }[]) started.add(r.term_id)
  }
  const keep = new Set<string>()
  for (const [i, t] of input.terms.entries()) {
    if (t.id && old.has(t.id)) {
      keep.add(t.id)
      // A term with bills keeps its money; only its name and order change.
      const patch = started.has(t.id) ? { label: t.label, position: i } : { label: t.label, position: i, percent: t.percent, issue_on: t.issue_on, due_on: t.due_on, last_error: null }
      await db.from('fee_terms').update(patch).eq('id', t.id)
    } else {
      await db.from('fee_terms').insert({ account_id: accountId, plan_id: planId, position: i, label: t.label, percent: t.percent, issue_on: t.issue_on, due_on: t.due_on })
    }
  }
  const drop = [...old.keys()].filter((tid) => !keep.has(tid) && !started.has(tid))
  if (drop.length) await db.from('fee_terms').delete().in('id', drop)
  return { id: planId! }
}

function variableCount(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

interface Template {
  body_text: string
  language: string | null
  buttons: { type?: string; url?: string }[] | null
}

async function sendNotice(
  db: SupabaseClient,
  plan: FeePlanRow,
  tpl: Template,
  term: FeeTermRow,
  student: StudentLite,
  parent: { name: string | null; phone: string | null; whatsapp_phone: string | null },
  invoice: { id: string; total: number; pay_token: string | null },
  school: string
): Promise<string | null> {
  try {
    const e164 = normalizeStorePhone(parent.whatsapp_phone || parent.phone || '', '91')
    if (!e164) return 'The parent has no WhatsApp number.'
    const token = await ensurePayToken(db, invoice)
    const { conversationId } = await resolveConversationByPhone(db, plan.account_id, e164, parent.name)
    const first = (parent.name ?? '').trim().split(/\s+/)[0] || 'Parent'
    const order = [first, `${term.label} fees`, student.name, formatAmount(Number(invoice.total)), longDate(term.due_on), school]
    const body = Array.from({ length: variableCount(tpl.body_text) }, (_, i) => cleanTemplateValue(order[i] ?? school))
    const buttonParams: Record<number, string> = {}
    ;(Array.isArray(tpl.buttons) ? tpl.buttons : []).forEach((b, i) => {
      if (String(b?.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b?.url ?? '')) buttonParams[i] = token
    })
    await sendMessageToConversation(db, plan.account_id, {
      conversationId,
      messageType: 'template',
      templateName: plan.notice_template_name!,
      templateLanguage: plan.notice_template_language || tpl.language || 'en',
      templateParams: body,
      templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
    })
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
}

/** Bills one term as far as the budget allows. Returns invoices made, and whether the term is finished. */
export async function billTerm(db: SupabaseClient, plan: FeePlanRow, term: FeeTermRow, budget: number): Promise<{ made: number; finished: boolean; error?: string }> {
  const settings = await loadInvoiceSettings(db, plan.account_id)
  if (!settings) return { made: 0, finished: false, error: 'Set up invoices first (Settings > Invoices), so fee bills carry your school details.' }

  const { data: terms } = await db.from('fee_terms').select('id, percent, position').eq('plan_id', plan.id).order('position')
  const all = (terms ?? []) as { id: string; percent: number; position: number }[]
  const idx = all.findIndex((t) => t.id === term.id)
  const isLast = idx === all.length - 1
  const lines = termLines(plan.items, Number(term.percent), isLast, all.slice(0, Math.max(0, idx)).map((t) => Number(t.percent)))
  if (lines.length === 0) return { made: 0, finished: true }

  const students = await planStudents(db, plan)
  const { data: done } = await db.from('fee_invoices').select('student_id').eq('term_id', term.id).limit(10000)
  const billed = new Set(((done ?? []) as { student_id: string }[]).map((d) => d.student_id))
  const waiting = students.filter((s) => !billed.has(s.id))

  let tpl: Template | null = null
  if (plan.notice_template_name && (await hasWhatsApp(db, plan.account_id))) {
    let q = db.from('message_templates').select('body_text, language, buttons').eq('account_id', plan.account_id).eq('name', plan.notice_template_name).eq('status', 'APPROVED')
    if (plan.notice_template_language) q = q.eq('language', plan.notice_template_language)
    const { data } = await q.limit(1).maybeSingle()
    tpl = (data as Template | null) ?? null
  }
  const school = await schoolName(db, plan.account_id)

  let made = 0
  for (const s of waiting) {
    if (made >= budget) break
    // Claim the student for this term first, so nobody is billed twice.
    const { data: claim } = await db.from('fee_invoices').insert({ account_id: plan.account_id, term_id: term.id, student_id: s.id }).select('id').maybeSingle()
    const claimId = (claim as { id: string } | null)?.id
    if (!claimId) continue
    if (!s.contact_id) {
      await db.from('fee_invoices').update({ notice_status: 'skipped', error: 'No parent is linked to this student.' }).eq('id', claimId)
      continue
    }
    const { data: c } = await db.from('contacts').select('name, phone, whatsapp_phone, email').eq('id', s.contact_id).maybeSingle()
    const parent = (c ?? { name: null, phone: null, whatsapp_phone: null }) as { name: string | null; phone: string | null; whatsapp_phone: string | null }
    try {
      const inv = await issueInvoice(db, plan.account_id, settings, {
        contactId: s.contact_id,
        customer: { name: parent.name || s.name, phone: parent.whatsapp_phone || parent.phone },
        fillFromContact: true,
        lines: lines.map((l) => ({ name: l.name, hsnSac: l.hsn || null, quantity: 1, unitPrice: l.amount, gstRate: l.gst_rate })),
        paid: null,
        notes: `${term.label} fees for ${s.name}, ${classLabel(s)}.`,
        date: indiaDate(),
        dueDate: term.due_on > indiaDate() ? term.due_on : indiaDate(),
      })
      made++
      let notice: 'sent' | 'failed' | 'skipped' = 'skipped'
      let error: string | null = plan.notice_template_name ? 'The fee notice template is not approved, or WhatsApp is not connected.' : null
      if (tpl) {
        error = await sendNotice(db, plan, tpl, term, s, parent, { id: inv.id, total: Number(inv.total), pay_token: (inv as unknown as { pay_token?: string | null }).pay_token ?? null }, school)
        notice = error ? 'failed' : 'sent'
      }
      await db.from('fee_invoices').update({ invoice_id: inv.id, notice_status: notice, error }).eq('id', claimId)
      // The fee bill by email too, when the parent has an email address (migration 109).
      const { emailDocument } = await import('@/lib/documents/deliver')
      await emailDocument(db, plan.account_id, { kind: 'invoice', id: inv.id })
    } catch (err) {
      // Give the student back so the next run tries again.
      await db.from('fee_invoices').delete().eq('id', claimId)
      return { made, finished: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
    }
  }
  return { made, finished: made < budget || waiting.length <= made }
}

/** The 5 minute job: bills the terms whose date has come. Returns invoices made. */
export async function runFeeSchedules(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isPoliteHour(now)) return 0
  const today = indiaDate(now)
  const { data, error } = await db.from('fee_terms').select('*').is('done_at', null).lte('issue_on', today).order('issue_on').limit(20)
  if (error) return 0 // migration 105 not run yet
  let budget = INVOICES_PER_RUN
  let made = 0
  for (const term of (data ?? []) as FeeTermRow[]) {
    if (budget <= 0) break
    const { data: p } = await db.from('fee_plans').select('*').eq('id', term.plan_id).maybeSingle()
    const plan = p as FeePlanRow | null
    if (!plan?.active) continue
    if (isBlocked(await getAccountAccessState(db, plan.account_id))) continue
    if (!(await isFeatureEnabled(db, plan.account_id, 'school'))) continue
    const res = await billTerm(db, plan, term, budget)
    budget -= res.made
    made += res.made
    await db
      .from('fee_terms')
      .update({ last_error: res.error ?? null, ...(res.finished && !res.error ? { done_at: new Date().toISOString() } : {}) })
      .eq('id', term.id)
  }
  return made
}
