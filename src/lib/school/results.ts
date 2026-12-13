/**
 * Exam results and progress cards (migration 103), server side.
 *
 * A marks sheet is matched to students, saved as one exam, and then sent:
 * each parent gets a WhatsApp template with a button to the student's
 * private progress card (/card/<token>), plus an email when the parent has
 * one. The 5 minute job sends in batches.
 */
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { hasWhatsApp } from '@/lib/compliance/reminders'
import { loadSender } from '@/lib/email/campaigns'
import { emailConfigured, sendEmail } from '@/lib/email/resend'
import { isFeatureEnabled } from '@/lib/features/features'
import { HEX_COLOR_RE, imageType, loadLogo } from '@/lib/invoices/issue'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { summarize, totalLine, type Mark, type SheetRow, type Subject } from './marks'
import { classLabel } from './students'

export const CARD_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/

export function newCardToken(): string {
  return randomBytes(16).toString('base64url')
}

export interface ExamRow {
  id: string
  account_id: string
  name: string
  exam_date: string | null
  subjects: Subject[]
  status: 'draft' | 'sending' | 'sent'
  template_name: string | null
  template_language: string | null
  send_email: boolean
  sent_count: number
  failed_count: number
  last_error: string | null
  sent_at: string | null
  created_at: string
  updated_at: string
}

interface StudentLite {
  id: string
  name: string
  class_name: string
  section: string
  roll_no: string
  admission_no: string | null
  contact_id: string | null
}

const lc = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

export interface MatchResult {
  matched: { student_id: string; row: SheetRow }[]
  unmatched: { row: number; reason: string }[]
}

/**
 * Finds the student for each row: by admission number, else class +
 * section + roll number, else class + section + name. Pure, for tests.
 */
export function matchRows(students: StudentLite[], rows: SheetRow[], needMarks = true): MatchResult {
  const byAdm = new Map<string, StudentLite>()
  const byRoll = new Map<string, StudentLite[]>()
  const byName = new Map<string, StudentLite[]>()
  for (const s of students) {
    if (s.admission_no) byAdm.set(lc(s.admission_no), s)
    const cls = `${lc(s.class_name)}|${lc(s.section)}`
    if (s.roll_no) (byRoll.get(`${cls}|${lc(s.roll_no)}`) ?? byRoll.set(`${cls}|${lc(s.roll_no)}`, []).get(`${cls}|${lc(s.roll_no)}`)!).push(s)
    ;(byName.get(`${cls}|${lc(s.name)}`) ?? byName.set(`${cls}|${lc(s.name)}`, []).get(`${cls}|${lc(s.name)}`)!).push(s)
  }
  const out: MatchResult = { matched: [], unmatched: [] }
  const seen = new Set<string>()
  for (const r of rows) {
    let s: StudentLite | undefined
    if (r.admission_no) s = byAdm.get(lc(r.admission_no))
    const cls = `${lc(r.class_name)}|${lc(r.section)}`
    if (!s && r.class_name && r.roll_no) {
      const hit = byRoll.get(`${cls}|${lc(r.roll_no)}`)
      if (hit?.length === 1) s = hit[0]
    }
    if (!s && r.class_name && r.name) {
      const hit = byName.get(`${cls}|${lc(r.name)}`)
      if (hit?.length === 1) s = hit[0]
    }
    if (!s) {
      const who = r.name || r.admission_no || `${r.class_name} ${r.section} roll ${r.roll_no}`.trim()
      out.unmatched.push({ row: r.row, reason: `No student found for ${who}.` })
      continue
    }
    if (seen.has(s.id)) {
      out.unmatched.push({ row: r.row, reason: `${s.name} appears twice in the file.` })
      continue
    }
    if (needMarks && r.marks.length === 0) {
      out.unmatched.push({ row: r.row, reason: `No marks for ${s.name}.` })
      continue
    }
    seen.add(s.id)
    out.matched.push({ student_id: s.id, row: r })
  }
  return out
}

export async function loadStudents(db: SupabaseClient, accountId: string): Promise<StudentLite[]> {
  const out: StudentLite[] = []
  for (let from = 0; ; from += 1000) {
    const { data } = await db
      .from('students')
      .select('id, name, class_name, section, roll_no, admission_no, contact_id')
      .eq('account_id', accountId)
      .eq('status', 'active')
      .order('id')
      .range(from, from + 999)
    const rows = (data ?? []) as StudentLite[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

/**
 * Saves the sheet's results for an exam that has not been sent. Students
 * already there keep their card link; students no longer in the sheet are
 * removed.
 */
export async function saveResults(
  db: SupabaseClient,
  exam: Pick<ExamRow, 'id' | 'account_id'>,
  rows: SheetRow[]
): Promise<MatchResult & { error?: string }> {
  const match = matchRows(await loadStudents(db, exam.account_id), rows)
  if (match.matched.length === 0) return { ...match, error: 'No row in the file matched a student. Check the admission numbers or class and roll numbers.' }
  const { data: existing } = await db.from('exam_results').select('id, student_id, token').eq('exam_id', exam.id)
  const old = new Map(((existing ?? []) as { id: string; student_id: string; token: string }[]).map((e) => [e.student_id, e]))
  const now = new Date().toISOString()
  const upserts = match.matched.map(({ student_id, row }) => ({
    account_id: exam.account_id,
    exam_id: exam.id,
    student_id,
    marks: row.marks,
    ...summarize(row.marks),
    remarks: row.remarks.slice(0, 300),
    token: old.get(student_id)?.token ?? newCardToken(),
    updated_at: now,
  }))
  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await db.from('exam_results').upsert(upserts.slice(i, i + 500), { onConflict: 'exam_id,student_id' })
    if (error) return { ...match, error: 'Could not save the results. Has migration 103 been run in Supabase?' }
  }
  const keep = new Set(match.matched.map((m) => m.student_id))
  const gone = [...old.values()].filter((e) => !keep.has(e.student_id)).map((e) => e.id)
  if (gone.length) await db.from('exam_results').delete().in('id', gone)
  return match
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

/** Results per 5 minute run, across all accounts. */
const SENDS_PER_RUN = 80

interface Template {
  body_text: string
  language: string | null
  buttons: { type?: string; url?: string }[] | null
}

export async function schoolName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

function variableCount(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://crm.lglright.com').replace(/\/+$/, '')
}

interface ResultToSend {
  id: string
  token: string
  total: number
  max_total: number
  percent: number
  grade: string
  student_id: string
}

interface Parent {
  name: string | null
  phone: string | null
  whatsapp_phone: string | null
  email: string | null
}

async function sendWhatsApp(
  db: SupabaseClient,
  exam: ExamRow,
  template: Template,
  r: ResultToSend,
  studentName: string,
  parent: Parent,
  school: string
): Promise<string | null> {
  try {
    const e164 = normalizeStorePhone(parent.whatsapp_phone || parent.phone || '', '91')
    if (!e164) return 'The parent has no WhatsApp number.'
    const { conversationId } = await resolveConversationByPhone(db, exam.account_id, e164, parent.name)
    const first = (parent.name ?? '').trim().split(/\s+/)[0] || 'Parent'
    const order = [first, exam.name, studentName, totalLine(r), school]
    const body = Array.from({ length: variableCount(template.body_text) }, (_, i) => cleanTemplateValue(order[i] ?? school))
    const buttonParams: Record<number, string> = {}
    ;(Array.isArray(template.buttons) ? template.buttons : []).forEach((b, i) => {
      if (String(b?.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b?.url ?? '')) buttonParams[i] = r.token
    })
    await sendMessageToConversation(db, exam.account_id, {
      conversationId,
      messageType: 'template',
      templateName: exam.template_name!,
      templateLanguage: exam.template_language || template.language || 'en',
      templateParams: body,
      templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
    })
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
}

async function finishExam(db: SupabaseClient, exam: ExamRow, error: string | null = null): Promise<void> {
  const [{ count: sent }, { count: failed }] = await Promise.all([
    db.from('exam_results').select('id', { count: 'exact', head: true }).eq('exam_id', exam.id).eq('wa_status', 'sent'),
    db.from('exam_results').select('id', { count: 'exact', head: true }).eq('exam_id', exam.id).in('wa_status', ['failed', 'skipped']),
  ])
  const now = new Date().toISOString()
  await db
    .from('exams')
    .update({ status: 'sent', sent_at: now, sent_count: sent ?? 0, failed_count: failed ?? 0, last_error: error, updated_at: now })
    .eq('id', exam.id)
}

/** The 5 minute job. Returns how many WhatsApp messages were sent. */
export async function runExamSends(db: SupabaseClient): Promise<number> {
  const { data: exams, error } = await db.from('exams').select('*').eq('status', 'sending').order('updated_at').limit(10)
  if (error) return 0 // migration 103 not run yet
  let budget = SENDS_PER_RUN
  let sent = 0
  for (const exam of (exams ?? []) as ExamRow[]) {
    if (budget <= 0) break
    if (isBlocked(await getAccountAccessState(db, exam.account_id))) continue
    if (!(await isFeatureEnabled(db, exam.account_id, 'school'))) continue
    if (!(await hasWhatsApp(db, exam.account_id))) {
      await finishExam(db, exam, 'WhatsApp is not connected, so nothing was sent.')
      continue
    }
    let q = db
      .from('message_templates')
      .select('body_text, language, buttons')
      .eq('account_id', exam.account_id)
      .eq('name', exam.template_name ?? '')
      .eq('status', 'APPROVED')
    if (exam.template_language) q = q.eq('language', exam.template_language)
    const { data: tpl } = await q.limit(1).maybeSingle()
    if (!tpl) {
      await finishExam(db, exam, `The template "${exam.template_name}" is not approved yet, so nothing was sent.`)
      continue
    }
    const school = await schoolName(db, exam.account_id)
    const email = exam.send_email && emailConfigured() ? await loadSender(db, exam.account_id).catch(() => null) : null

    const { data: waiting } = await db
      .from('exam_results')
      .select('id, token, total, max_total, percent, grade, student_id')
      .eq('exam_id', exam.id)
      .is('wa_status', null)
      .limit(budget)
    const list = (waiting ?? []) as ResultToSend[]
    for (const r of list) {
      if (budget <= 0) break
      // Claim it, so two runs never send the same card twice.
      const { data: claimed } = await db
        .from('exam_results')
        .update({ wa_status: 'sending', updated_at: new Date().toISOString() })
        .eq('id', r.id)
        .is('wa_status', null)
        .select('id')
        .maybeSingle()
      if (!claimed) continue
      budget--
      const { data: st } = await db.from('students').select('name, contact_id, second_contact_id').eq('id', r.student_id).maybeSingle()
      const student = st as { name: string; contact_id: string | null; second_contact_id: string | null } | null
      let parent: Parent | null = null
      if (student?.contact_id) {
        const { data: c } = await db.from('contacts').select('name, phone, whatsapp_phone, email').eq('id', student.contact_id).maybeSingle()
        parent = (c as Parent | null) ?? null
      }
      let waStatus: 'sent' | 'failed' | 'skipped' = 'skipped'
      let waError: string | null = 'No parent is linked to this student.'
      if (student && parent) {
        waError = await sendWhatsApp(db, exam, tpl as Template, r, student.name, parent, school)
        waStatus = waError ? 'failed' : 'sent'
        if (!waError) sent++
      }
      let emailStatus: 'sent' | 'failed' | 'skipped' | null = null
      if (email && student && parent?.email) {
        try {
          const link = `${appUrl()}/card/${r.token}`
          const first = (parent.name ?? '').trim().split(/\s+/)[0] || 'Parent'
          await sendEmail({
            fromName: email.fromName,
            fromAddress: email.fromAddress,
            replyTo: email.replyTo,
            to: parent.email,
            subject: `${exam.name} results: ${student.name}`,
            text: `Dear ${first},\n\nThe ${exam.name} results of ${student.name} are ready.\nTotal: ${totalLine(r)}\n\nSee the full progress card here:\n${link}\n\nRegards,\n${school}`,
          })
          emailStatus = 'sent'
        } catch {
          emailStatus = 'failed'
        }
      }
      await db
        .from('exam_results')
        .update({ wa_status: waStatus, wa_error: waError, email_status: emailStatus, sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', r.id)
    }
    const { count: left } = await db.from('exam_results').select('id', { count: 'exact', head: true }).eq('exam_id', exam.id).is('wa_status', null)
    if (!left) await finishExam(db, exam)
  }
  return sent
}

// ------------------------------------------------------------
// The public progress card
// ------------------------------------------------------------

export interface CardData {
  school: string
  logo: string | null
  brandColor: string | null
  address: string | null
  exam: string
  examDate: string | null
  student: string
  className: string
  rollNo: string
  admissionNo: string | null
  marks: Mark[]
  total: number
  maxTotal: number
  percent: number
  grade: string
  remarks: string
}

/** What /card/<token> shows, or null. Marks the card as seen. */
export async function loadCard(db: SupabaseClient, token: string): Promise<CardData | null> {
  if (!CARD_TOKEN_RE.test(token)) return null
  const { data } = await db
    .from('exam_results')
    .select('id, account_id, exam_id, student_id, marks, total, max_total, percent, grade, remarks, viewed_at')
    .eq('token', token)
    .maybeSingle()
  const r = data as {
    id: string; account_id: string; exam_id: string; student_id: string; marks: Mark[]; total: number; max_total: number
    percent: number; grade: string; remarks: string; viewed_at: string | null
  } | null
  if (!r) return null
  if (isBlocked(await getAccountAccessState(db, r.account_id))) return null
  const [{ data: e }, { data: s }, { data: inv }] = await Promise.all([
    db.from('exams').select('name, exam_date').eq('id', r.exam_id).maybeSingle(),
    db.from('students').select('name, class_name, section, roll_no, admission_no').eq('id', r.student_id).maybeSingle(),
    db.from('invoice_settings').select('*').eq('account_id', r.account_id).maybeSingle(),
  ])
  const exam = e as { name: string; exam_date: string | null } | null
  const st = s as { name: string; class_name: string; section: string; roll_no: string; admission_no: string | null } | null
  if (!exam || !st) return null
  if (!r.viewed_at) await db.from('exam_results').update({ viewed_at: new Date().toISOString() }).eq('id', r.id)
  const settings = inv as { brand_color?: string | null; address?: string | null } | null
  const brand = settings?.brand_color ?? null
  const logo = await loadLogo(db, r.account_id).catch(() => null)
  return {
    school: await schoolName(db, r.account_id),
    logo: logo ? `data:${imageType(logo)};base64,${Buffer.from(logo).toString('base64')}` : null,
    brandColor: brand && HEX_COLOR_RE.test(brand) ? brand : null,
    address: settings?.address ?? null,
    exam: exam.name,
    examDate: exam.exam_date,
    student: st.name,
    className: classLabel(st),
    rollNo: st.roll_no,
    admissionNo: st.admission_no,
    marks: Array.isArray(r.marks) ? r.marks : [],
    total: Number(r.total),
    maxTotal: Number(r.max_total),
    percent: Number(r.percent),
    grade: r.grade,
    remarks: r.remarks,
  }
}
