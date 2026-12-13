// ============================================================
// Document checklists (migration 087). Server only.
//
//   cleanItems / parseChecklist      the reusable lists
//   addChecklistToDeal               copy a list onto a deal
//   loadDealChecklists               a deal's lists with their items
//   requestDocuments                 WhatsApp the customer what is missing
//   saveDocumentFile                 store a file and tick the item off
//   runDocumentReminders             the 5 minute job
// ============================================================

import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { extensionForMime, sanitizeFilename } from '@/lib/media/filename'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export const MAX_ITEMS = 30
export const LABEL_MAX = 80
/** Largest upload: 10 MB. */
export const DOC_MAX_BYTES = 10 * 1024 * 1024
export const DOC_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/

export interface ChecklistItemDef {
  label: string
  required: boolean
}

export interface DealChecklistItem {
  id: string
  checklist_id: string
  label: string
  required: boolean
  position: number
  status: 'missing' | 'received' | 'rejected'
  file_url: string | null
  file_name: string | null
  received_via: 'upload' | 'chat' | 'manual' | null
  received_at: string | null
  note: string | null
}

export interface DealChecklist {
  id: string
  account_id: string
  deal_id: string
  name: string
  upload_token: string
  requested_at: string | null
  reminders_sent: number
  last_reminder_at: string | null
  reminders_paused: boolean
  reminder_error: string | null
  completed_at: string | null
  created_at: string
  items: DealChecklistItem[]
}

export interface ChecklistSettings {
  reminders_enabled: boolean
  gap_days: number
  max_reminders: number
  template_name: string | null
  template_language: string | null
  /** Ask "Which document is this?" when a customer sends a file (migration 100). */
  ask_on_file: boolean
}

export const CHECKLIST_COLUMNS =
  'id, account_id, deal_id, name, upload_token, requested_at, reminders_sent, last_reminder_at, reminders_paused, reminder_error, completed_at, created_at'
export const ITEM_COLUMNS =
  'id, checklist_id, label, required, position, status, file_url, file_name, received_via, received_at, note'

// ------------------------------------------------------------
// Lists and settings
// ------------------------------------------------------------

export function cleanLabel(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX) : ''
}

/** Items from the settings form. Blank lines dropped, duplicates merged. */
export function cleanItems(raw: unknown): ChecklistItemDef[] | null {
  if (!Array.isArray(raw)) return null
  const out: ChecklistItemDef[] = []
  for (const r of raw) {
    const obj = typeof r === 'string' ? { label: r, required: true } : (r as Record<string, unknown> | null)
    const label = cleanLabel(obj?.label)
    if (!label || out.some((o) => o.label.toLowerCase() === label.toLowerCase())) continue
    out.push({ label, required: obj?.required !== false })
  }
  return out.length >= 1 && out.length <= MAX_ITEMS ? out : null
}

export function parseChecklist(body: Record<string, unknown>): { name: string; items: ChecklistItemDef[] } | { error: string } {
  const name = cleanLabel(body.name)
  if (!name) return { error: 'Give the checklist a name.' }
  const items = cleanItems(body.items)
  if (!items) return { error: `Add 1 to ${MAX_ITEMS} documents.` }
  return { name, items }
}

export function normalizeChecklistSettings(row: Record<string, unknown> | null): ChecklistSettings {
  const int = (v: unknown, min: number, max: number, d: number) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= min && n <= max ? n : d
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    reminders_enabled: row?.reminders_enabled === true,
    gap_days: int(row?.gap_days, 1, 30, 3),
    max_reminders: int(row?.max_reminders, 1, 10, 4),
    template_name: str(row?.template_name),
    template_language: str(row?.template_language),
    ask_on_file: row?.ask_on_file !== false,
  }
}

export function parseChecklistSettings(body: Record<string, unknown>): ChecklistSettings | { error: string } {
  const gap = Number(body.gap_days)
  const max = Number(body.max_reminders)
  if (!Number.isInteger(gap) || gap < 1 || gap > 30) return { error: 'Days between reminders must be 1 to 30.' }
  if (!Number.isInteger(max) || max < 1 || max > 10) return { error: 'Reminders must be 1 to 10.' }
  const tpl = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
  const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
  return {
    reminders_enabled: body.reminders_enabled === true,
    gap_days: gap,
    max_reminders: max,
    template_name: tpl || null,
    template_language: tpl ? lang || null : null,
    ask_on_file: body.ask_on_file !== false,
  }
}

export async function loadChecklistSettings(db: SupabaseClient, accountId: string): Promise<ChecklistSettings> {
  const { data } = await db.from('checklist_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeChecklistSettings((data as Record<string, unknown> | null) ?? null)
}

// ------------------------------------------------------------
// Progress
// ------------------------------------------------------------

export function isDone(item: Pick<DealChecklistItem, 'status'>): boolean {
  return item.status === 'received'
}

/** Required documents still to come (missing or asked for again). */
export function pendingItems<T extends Pick<DealChecklistItem, 'status' | 'required'>>(items: T[]): T[] {
  return items.filter((i) => i.required && !isDone(i))
}

export function progress(items: Pick<DealChecklistItem, 'status' | 'required'>[]): { done: number; total: number } {
  const required = items.filter((i) => i.required)
  return { done: required.filter(isDone).length, total: required.length }
}

/** "PAN card, Aadhaar card and Photo" */
export function joinLabels(labels: string[], max = 8): string {
  const list = labels.slice(0, max)
  const more = labels.length - list.length
  if (more > 0) list.push(`${more} more`)
  if (list.length <= 1) return list.join('')
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

// ------------------------------------------------------------
// Links
// ------------------------------------------------------------

function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

export function newDocToken(): string {
  return randomBytes(16).toString('base64url')
}

export function uploadPageUrl(token: string): string | null {
  const base = siteBaseUrl()
  return base ? `${base}/docs/${token}` : null
}

// ------------------------------------------------------------
// Deals
// ------------------------------------------------------------

export async function loadDealChecklists(db: SupabaseClient, accountId: string, dealId: string): Promise<DealChecklist[]> {
  const { data, error } = await db
    .from('deal_checklists')
    .select(CHECKLIST_COLUMNS)
    .eq('account_id', accountId)
    .eq('deal_id', dealId)
    .order('created_at')
  if (error || !data?.length) return []
  const lists = data as unknown as Omit<DealChecklist, 'items'>[]
  const { data: items } = await db
    .from('deal_checklist_items')
    .select(ITEM_COLUMNS)
    .in('checklist_id', lists.map((l) => l.id))
    .order('position')
  const byList = new Map<string, DealChecklistItem[]>()
  for (const it of (items ?? []) as DealChecklistItem[]) {
    byList.set(it.checklist_id, [...(byList.get(it.checklist_id) ?? []), it])
  }
  return lists.map((l) => ({ ...l, items: byList.get(l.id) ?? [] }))
}

/** Copies a reusable list (or a one-off list of labels) onto a deal. */
export async function addChecklistToDeal(
  db: SupabaseClient,
  accountId: string,
  dealId: string,
  list: { name: string; items: ChecklistItemDef[] },
): Promise<string> {
  const { data, error } = await db
    .from('deal_checklists')
    .insert({ account_id: accountId, deal_id: dealId, name: list.name, upload_token: newDocToken() })
    .select('id')
    .single()
  if (error || !data) throw new Error(error?.message ?? 'Could not add the checklist.')
  const id = (data as { id: string }).id
  const { error: itemsError } = await db.from('deal_checklist_items').insert(
    list.items.map((it, i) => ({ account_id: accountId, checklist_id: id, label: it.label, required: it.required, position: i })),
  )
  if (itemsError) {
    await db.from('deal_checklists').delete().eq('id', id)
    throw new Error(itemsError.message)
  }
  return id
}

/**
 * After an item changed: marks the list complete (and tells the team)
 * when every required document is in, or open again when one is asked
 * for again.
 */
export async function refreshCompletion(db: SupabaseClient, checklistId: string): Promise<void> {
  const { data: list } = await db
    .from('deal_checklists')
    .select('id, account_id, deal_id, name, completed_at')
    .eq('id', checklistId)
    .maybeSingle()
  if (!list) return
  const l = list as { id: string; account_id: string; deal_id: string; name: string; completed_at: string | null }
  const { data: items } = await db.from('deal_checklist_items').select('status, required').eq('checklist_id', checklistId)
  const p = progress((items ?? []) as Pick<DealChecklistItem, 'status' | 'required'>[])
  const complete = p.total > 0 && p.done === p.total
  const now = new Date().toISOString()
  if (complete && !l.completed_at) {
    const { data: claimed } = await db
      .from('deal_checklists')
      .update({ completed_at: now, updated_at: now })
      .eq('id', l.id)
      .is('completed_at', null)
      .select('id')
      .maybeSingle()
    if (claimed) await notifyComplete(db, l)
  } else if (!complete && l.completed_at) {
    await db.from('deal_checklists').update({ completed_at: null, updated_at: now }).eq('id', l.id)
  } else {
    await db.from('deal_checklists').update({ updated_at: now }).eq('id', l.id)
  }
}

async function notifyComplete(db: SupabaseClient, l: { account_id: string; deal_id: string; name: string }): Promise<void> {
  try {
    const { data: deal } = await db
      .from('deals')
      .select('title, contact_id, pipeline_id, contact:contacts(name)')
      .eq('id', l.deal_id)
      .maybeSingle()
    const d = deal as { title: string; contact_id: string | null; pipeline_id: string; contact: { name: string | null } | null } | null
    const who = d?.contact?.name?.trim() || 'The customer'
    const title = `All documents received: ${d?.title ?? l.name}`
    const body = `${who} has sent every document on "${l.name}".`
    const { data: profiles } = await db.from('profiles').select('user_id').eq('account_id', l.account_id)
    const userIds = ((profiles ?? []) as { user_id: string }[]).map((p) => p.user_id)
    if (userIds.length) {
      await db.from('notifications').insert(
        userIds.map((u) => ({
          account_id: l.account_id,
          user_id: u,
          type: 'documents_complete',
          deal_id: l.deal_id,
          contact_id: d?.contact_id ?? null,
          title: title.slice(0, 250),
          body: body.slice(0, 500),
        })),
      )
    }
    await sendPushToAccount(db, {
      accountId: l.account_id,
      payload: { title, body, url: d ? `/pipelines?pipeline=${d.pipeline_id}&deal=${l.deal_id}` : '/pipelines', conversationId: '' },
    })
  } catch (err) {
    console.error('[documents] completion alert failed:', err)
  }
}

// ------------------------------------------------------------
// Files
// ------------------------------------------------------------

const ALLOWED: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

/** The file's real type from its first bytes, or null when not allowed. */
export function sniffDocType(bytes: Uint8Array): string | null {
  const b = bytes
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x)
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  if (at(4, 0x66, 0x74, 0x79, 0x70)) {
    const brand = String.fromCharCode(...b.slice(8, 12))
    if (/^(heic|heix|hevc|heim|heis)$/.test(brand)) return 'image/heic'
    if (/^(mif1|msf1)$/.test(brand)) return 'image/heif'
  }
  return null
}

/** "PAN card.pdf" style name for the stored copy. */
export function documentFileName(label: string, mime: string, original?: string | null): string {
  const ext = ALLOWED[mime] ?? extensionForMime(mime) ?? 'bin'
  const base = sanitizeFilename(label).replace(/\.[a-z0-9]+$/i, '') || 'document'
  const fromOriginal = original ? sanitizeFilename(original) : ''
  return fromOriginal && fromOriginal.length <= 120 && fromOriginal.toLowerCase().endsWith(`.${ext}`)
    ? `${base} - ${fromOriginal}`.slice(0, 200)
    : `${base}.${ext}`
}

/** Stores the file privately and ticks the item off. Returns the item's file link. */
export async function saveDocumentFile(
  db: SupabaseClient,
  item: { id: string; checklist_id: string; label: string; account_id: string },
  file: { bytes: Uint8Array; mime: string; name?: string | null },
  via: 'upload' | 'chat',
): Promise<string> {
  const name = documentFileName(item.label, file.mime, file.name)
  const path = `account-${item.account_id}/documents/${item.checklist_id}/${item.id}-${Date.now()}.${ALLOWED[file.mime] ?? 'bin'}`
  const { error } = await db.storage
    .from(PRIVATE_FILES_BUCKET)
    .upload(path, file.bytes, { contentType: file.mime, cacheControl: '3600', upsert: false })
  if (error) throw new Error(`Could not store the file: ${error.message}`)
  const url = privateFileUrl(path)
  const now = new Date().toISOString()
  const { error: upd } = await db
    .from('deal_checklist_items')
    .update({ status: 'received', file_url: url, file_name: name, received_via: via, received_at: now, note: null, updated_at: now })
    .eq('id', item.id)
  if (upd) throw new Error(upd.message)
  await refreshCompletion(db, item.checklist_id)
  return url
}

// ------------------------------------------------------------
// Messages
// ------------------------------------------------------------

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

/** The plain WhatsApp message (inside the 24 hour window). */
export function requestText(args: { name: string | null; dealTitle: string; missing: string[]; link: string | null; business: string; reminder: boolean }): string {
  const lines = [
    args.reminder
      ? `Hi ${firstName(args.name)}, a gentle reminder: to continue with your ${args.dealTitle} we still need:`
      : `Hi ${firstName(args.name)}, to get started on your ${args.dealTitle} we need these documents:`,
    '',
    ...args.missing.slice(0, 20).map((m) => `• ${m}`),
    '',
    args.link
      ? `You can send them here as photos or PDFs, or upload them securely at ${args.link}`
      : 'You can send them here as photos or PDFs.',
  ]
  if (args.business) lines.push('', `Thank you, ${args.business}`)
  return lines.join('\n')
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

/**
 * WhatsApps the customer the documents still missing on one list, with
 * the upload link. Uses the template when one is chosen (needed outside
 * the 24 hour window), else a plain message. Null when sent, else why
 * not. Never throws.
 */
export async function requestDocuments(
  db: SupabaseClient,
  checklistId: string,
  opts: { reminder: boolean; settings?: ChecklistSettings },
): Promise<string | null> {
  try {
    const { data } = await db
      .from('deal_checklists')
      .select(`${CHECKLIST_COLUMNS}, deal:deals(title, conversation_id, contact:contacts(name, phone))`)
      .eq('id', checklistId)
      .maybeSingle()
    const list = data as unknown as (Omit<DealChecklist, 'items'> & {
      deal: { title: string; conversation_id: string | null; contact: { name: string | null; phone: string | null } | null } | null
    }) | null
    if (!list?.deal) return 'The deal was not found.'
    if (isBlocked(await getAccountAccessState(db, list.account_id))) return 'The CRM account is paused.'
    const { data: items } = await db.from('deal_checklist_items').select('label, status, required, position').eq('checklist_id', checklistId).order('position')
    const missing = pendingItems((items ?? []) as { label: string; status: DealChecklistItem['status']; required: boolean }[]).map((i) => i.label)
    if (missing.length === 0) return 'Every document is already in.'

    let conversationId = list.deal.conversation_id
    if (!conversationId) {
      const e164 = normalizeStorePhone(list.deal.contact?.phone ?? '', '91')
      if (!e164) return 'The customer has no WhatsApp number.'
      conversationId = (await resolveConversationByPhone(db, list.account_id, e164, list.deal.contact?.name ?? null)).conversationId
    }

    const settings = opts.settings ?? (await loadChecklistSettings(db, list.account_id))
    const business = await businessName(db, list.account_id)
    const link = uploadPageUrl(list.upload_token)
    const name = firstName(list.deal.contact?.name)

    if (settings.template_name) {
      let tq = db
        .from('message_templates')
        .select('body_text, language, buttons')
        .eq('account_id', list.account_id)
        .eq('name', settings.template_name)
        .eq('status', 'APPROVED')
      if (settings.template_language) tq = tq.eq('language', settings.template_language)
      const { data: tpl } = await tq.limit(1).maybeSingle()
      if (!tpl) return `The template "${settings.template_name}" is not approved yet.`
      const template = tpl as { body_text: string; language: string | null; buttons: unknown }
      let count = 0
      for (const m of template.body_text.matchAll(/\{\{(\d+)\}\}/g)) count = Math.max(count, Number(m[1]))
      const order = [name, list.deal.title, joinLabels(missing), business]
      const body = Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? business))
      // A URL button ending in {{1}} gets the upload token.
      const buttons = Array.isArray(template.buttons) ? (template.buttons as { type?: string; url?: string }[]) : []
      const buttonParams: Record<number, string> = {}
      buttons.forEach((b, i) => {
        if (String(b.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b.url ?? '')) buttonParams[i] = list.upload_token
      })
      await sendMessageToConversation(db, list.account_id, {
        conversationId,
        messageType: 'template',
        templateName: settings.template_name,
        templateLanguage: settings.template_language || template.language || 'en',
        templateParams: body,
        templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
      })
    } else {
      await sendMessageToConversation(db, list.account_id, {
        conversationId,
        messageType: 'text',
        contentText: requestText({ name: list.deal.contact?.name ?? null, dealTitle: list.deal.title, missing, link, business, reminder: opts.reminder }),
      })
    }
    return null
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    if (/24|window|re-engage|131047/i.test(message)) {
      return 'The chat has been quiet for more than 24 hours, so WhatsApp needs a template. Choose one in Settings > Deals > Document checklists.'
    }
    return message
  }
}

// ------------------------------------------------------------
// Reminders
// ------------------------------------------------------------

/** Reminders go out between 10 am and 7 pm India time. */
export function isReminderHour(now = new Date()): boolean {
  const h = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours()
  return h >= 10 && h < 19
}

/** True when this list is due a reminder now. */
export function reminderDue(
  list: Pick<DealChecklist, 'requested_at' | 'last_reminder_at' | 'reminders_sent' | 'reminders_paused' | 'completed_at'>,
  settings: Pick<ChecklistSettings, 'gap_days' | 'max_reminders'>,
  now: Date,
): boolean {
  if (list.completed_at || list.reminders_paused || !list.requested_at) return false
  if (list.reminders_sent >= settings.max_reminders) return false
  const last = Date.parse(list.last_reminder_at ?? list.requested_at)
  return now.getTime() - last >= settings.gap_days * 86_400_000 - 30 * 60_000
}

/** The 5 minute job. Returns how many reminders were sent. */
export async function runDocumentReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isReminderHour(now)) return 0
  const { data: accounts, error } = await db.from('checklist_settings').select('*').eq('reminders_enabled', true)
  if (error || !accounts?.length) return 0 // none on, or migration 087 not run
  let sent = 0
  for (const row of accounts as Record<string, unknown>[]) {
    const accountId = row.account_id as string
    const settings = normalizeChecklistSettings(row)
    const { data: lists } = await db
      .from('deal_checklists')
      .select('id, requested_at, last_reminder_at, reminders_sent, reminders_paused, completed_at')
      .eq('account_id', accountId)
      .is('completed_at', null)
      .eq('reminders_paused', false)
      .not('requested_at', 'is', null)
      .lt('reminders_sent', settings.max_reminders)
      .limit(200)
    for (const l of (lists ?? []) as Pick<DealChecklist, 'id' | 'requested_at' | 'last_reminder_at' | 'reminders_sent' | 'reminders_paused' | 'completed_at'>[]) {
      if (!reminderDue(l, settings, now)) continue
      // Claim first, so two runs never send the same reminder.
      const { data: claimed } = await db
        .from('deal_checklists')
        .update({ reminders_sent: l.reminders_sent + 1, last_reminder_at: now.toISOString() })
        .eq('id', l.id)
        .eq('reminders_sent', l.reminders_sent)
        .select('id')
        .maybeSingle()
      if (!claimed) continue
      const reason = await requestDocuments(db, l.id, { reminder: true, settings })
      if (reason === null) {
        sent++
        await db.from('deal_checklists').update({ reminder_error: null }).eq('id', l.id)
      } else if (reason === 'Every document is already in.') {
        await refreshCompletion(db, l.id)
      } else {
        // Give the count back; try again tomorrow.
        await db
          .from('deal_checklists')
          .update({
            reminders_sent: l.reminders_sent,
            last_reminder_at: new Date(now.getTime() - (settings.gap_days - 1) * 86_400_000).toISOString(),
            reminder_error: reason,
          })
          .eq('id', l.id)
      }
    }
  }
  return sent
}

// ------------------------------------------------------------
// For the "status" reply
// ------------------------------------------------------------

/** Missing required documents per deal, for the status reply. */
export async function pendingDocumentsByDeal(db: SupabaseClient, dealIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!dealIds.length) return out
  const { data: lists, error } = await db.from('deal_checklists').select('id, deal_id').in('deal_id', dealIds).is('completed_at', null)
  if (error || !lists?.length) return out
  const dealOf = new Map((lists as { id: string; deal_id: string }[]).map((l) => [l.id, l.deal_id]))
  const { data: items } = await db
    .from('deal_checklist_items')
    .select('checklist_id, label, status, required, position')
    .in('checklist_id', [...dealOf.keys()])
    .order('position')
  for (const it of pendingItems((items ?? []) as { checklist_id: string; label: string; status: DealChecklistItem['status']; required: boolean }[])) {
    const d = dealOf.get(it.checklist_id)!
    out.set(d, [...(out.get(d) ?? []), it.label])
  }
  return out
}
