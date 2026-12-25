/**
 * Construction projects (migration 107), server side. Saving a project
 * and its stage payment plan, billing a stage when it is done (the GST
 * invoice goes to the owner on WhatsApp with the pay link, and the usual
 * payment reminders follow), and sending progress updates with photos.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { findOrCreateContact } from '@/lib/api/v1/contacts'
import { addDays, isWindowError } from '@/lib/invoices/reminders'
import { indiaDate } from '@/lib/invoices/gst'
import { issueInvoice, loadInvoiceSettings, sendInvoice } from '@/lib/invoices/issue'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { syncStageTasks } from './stage-tasks'
import { firstName, stageAmount, stageLineName, updateMessage, type ProjectInput, type StageStatus } from './plan'
import type { Delivery } from '@/lib/documents/deliver'
import type { SendPreview } from '@/lib/send-preview/types'

export interface ProjectRow {
  id: string
  account_id: string
  contact_id: string | null
  deal_id: string | null
  name: string
  site: string
  kind: string
  contract_value: number
  gst_rate: number
  hsn: string
  due_days: number
  status: string
  start_date: string | null
  notes: string
  created_at: string
  updated_at: string
}

export interface StageRow {
  id: string
  account_id: string
  project_id: string
  position: number
  name: string
  percent: number
  status: StageStatus
  started_at: string | null
  done_at: string | null
  invoice_id: string | null
  billed_at: string | null
  bill_error: string | null
  assigned_to?: string | null
  due_date?: string | null
}

export interface ProjectSettings {
  enabled: boolean
  template_name: string | null
  template_language: string | null
}

export async function loadProjectSettings(db: SupabaseClient, accountId: string): Promise<ProjectSettings> {
  const { data } = await db.from('project_settings').select('enabled, template_name, template_language').eq('account_id', accountId).maybeSingle()
  const r = (data ?? {}) as Partial<ProjectSettings>
  return { enabled: Boolean(r.enabled), template_name: r.template_name ?? null, template_language: r.template_language ?? null }
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

/** The owner: an existing contact, or a phone (and name) to find or create one. */
export async function resolveOwner(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  input: Pick<ProjectInput, 'contact_id' | 'owner_phone' | 'owner_name'>,
): Promise<string | { error: string }> {
  if (input.owner_phone) {
    const e164 = normalizeStorePhone(input.owner_phone, '91')
    if (!e164) return { error: "The owner's phone is not a valid number." }
    const { id } = await findOrCreateContact(db, accountId, userId, { phone: e164, name: input.owner_name || null })
    return id
  }
  const { data } = await db.from('contacts').select('id').eq('id', input.contact_id!).eq('account_id', accountId).maybeSingle()
  return data ? input.contact_id! : { error: 'Owner contact not found' }
}

/** Saves a project and its stages. Stages already billed keep their share. */
export async function saveProject(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  input: ProjectInput,
  id: string | null,
): Promise<{ id: string } | { error: string }> {
  const owner = await resolveOwner(db, accountId, userId, input)
  if (typeof owner !== 'string') return owner
  let dealId = input.deal_id
  if (dealId) {
    const { data } = await db.from('deals').select('id').eq('id', dealId).eq('account_id', accountId).maybeSingle()
    if (!data) dealId = null
  }
  const now = new Date().toISOString()
  const fields = {
    contact_id: owner,
    deal_id: dealId,
    name: input.name,
    site: input.site,
    kind: input.kind,
    contract_value: input.contract_value,
    gst_rate: input.gst_rate,
    hsn: input.hsn,
    due_days: input.due_days,
    status: input.status,
    start_date: input.start_date,
    notes: input.notes,
    updated_at: now,
  }

  let projectId = id
  if (projectId) {
    const { data, error } = await db.from('projects').update(fields).eq('id', projectId).eq('account_id', accountId).select('id').maybeSingle()
    if (error) return { error: 'Could not save.' }
    if (!data) return { error: 'Not found' }
  } else {
    const { data, error } = await db.from('projects').insert({ ...fields, account_id: accountId, created_by: userId }).select('id').single()
    if (error || !data) return { error: 'Could not save. Has migration 107 been run in Supabase?' }
    projectId = (data as { id: string }).id
  }

  // Only members of this business can be given a stage.
  const { data: team } = await db.from('profiles').select('user_id').eq('account_id', accountId)
  const members = new Set(((team ?? []) as { user_id: string }[]).map((m) => m.user_id))
  const work = (s: ProjectInput['stages'][number]) => ({
    ...(s.assigned_to !== undefined ? { assigned_to: s.assigned_to && members.has(s.assigned_to) ? s.assigned_to : null } : {}),
    ...(s.due_date !== undefined ? { due_date: s.due_date } : {}),
  })

  const { data: existing } = await db.from('project_stages').select('id, status, billed_at').eq('project_id', projectId)
  const old = new Map(((existing ?? []) as { id: string; status: StageStatus; billed_at: string | null }[]).map((s) => [s.id, s]))
  const keep = new Set<string>()
  for (const [i, s] of input.stages.entries()) {
    const prev = s.id ? old.get(s.id) : undefined
    if (prev) {
      keep.add(prev.id)
      // A billed stage keeps its share, so the bill and the plan agree.
      const patch = { name: s.name, position: i, ...(prev.billed_at ? {} : { percent: s.percent }), ...work(s) }
      await db.from('project_stages').update(patch).eq('id', prev.id)
    } else {
      await db.from('project_stages').insert({ account_id: accountId, project_id: projectId, position: i, name: s.name, percent: s.percent, ...work(s) })
    }
  }
  // Billed or finished stages are never deleted.
  const drop = [...old.values()].filter((s) => !keep.has(s.id) && !s.billed_at && s.status !== 'done').map((s) => s.id)
  if (drop.length) await db.from('project_stages').delete().in('id', drop)
  await syncStageTasks(db, accountId, userId, projectId!)
  return { id: projectId! }
}

export async function loadProject(db: SupabaseClient, accountId: string, id: string): Promise<{ project: ProjectRow; stages: StageRow[] } | null> {
  const { data } = await db.from('projects').select('*').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) return null
  const { data: st } = await db.from('project_stages').select('*').eq('project_id', id).order('position')
  return { project: data as ProjectRow, stages: (st ?? []) as StageRow[] }
}

async function ownerChat(db: SupabaseClient, accountId: string, contactId: string | null) {
  if (!contactId) throw new Error('This project has no owner.')
  const { data } = await db.from('contacts').select('name, phone, whatsapp_phone').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  const c = data as { name: string | null; phone: string | null; whatsapp_phone: string | null } | null
  const e164 = normalizeStorePhone(c?.whatsapp_phone || c?.phone || '', '91')
  if (!e164) throw new Error('The owner has no WhatsApp number.')
  const { conversationId } = await resolveConversationByPhone(db, accountId, e164, c?.name ?? null)
  return { conversationId, name: c?.name ?? null, phone: e164 }
}

/**
 * The "Check before sending" preview of an update: the message the owner
 * gets, with the same wording as sendProjectUpdate. Sends nothing.
 */
export async function previewProjectUpdate(
  db: SupabaseClient,
  accountId: string,
  project: Pick<ProjectRow, 'name' | 'contact_id'>,
  update: { body: string; photos: string[] },
): Promise<SendPreview> {
  if (!project.contact_id) throw new Error('This project has no owner.')
  const { data } = await db.from('contacts').select('name, phone, whatsapp_phone').eq('id', project.contact_id).eq('account_id', accountId).maybeSingle()
  const c = data as { name: string | null; phone: string | null; whatsapp_phone: string | null } | null
  const phone = c?.whatsapp_phone || c?.phone || null
  const notes: string[] = []
  if (!phone) notes.push('The owner has no WhatsApp number.')
  if (update.photos.length > 0) notes.push(`${update.photos.length} photo${update.photos.length === 1 ? '' : 's'} follow the message.`)
  notes.push('If the owner has not written in the last 24 hours, the update template from Settings goes instead.')
  const business = await businessName(db, accountId)
  return {
    title: `Update on ${project.name}`,
    recipient: { name: c?.name ?? null, whatsapp: phone, email: null },
    parts: phone ? [{ channel: 'whatsapp', kind: 'text', text: updateMessage({ owner: c?.name ?? null, project: project.name, body: update.body, business }) }] : [],
    notes,
  }
}

/**
 * Sends one update to the owner. Inside the 24 hour window: the message,
 * then each photo. Outside it: the update template (photos then wait for
 * the owner to reply). Returns the outcome to store. Never throws.
 */
export async function sendProjectUpdate(
  db: SupabaseClient,
  accountId: string,
  project: Pick<ProjectRow, 'name' | 'contact_id'>,
  update: { body: string; photos: string[] },
  senderId: string | null,
): Promise<{ status: 'sent' | 'partly_sent' | 'failed'; error: string | null }> {
  let chat: Awaited<ReturnType<typeof ownerChat>>
  try {
    chat = await ownerChat(db, accountId, project.contact_id)
  } catch (err) {
    return { status: 'failed', error: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
  }
  const business = await businessName(db, accountId)
  try {
    await sendMessageToConversation(db, accountId, {
      conversationId: chat.conversationId,
      messageType: 'text',
      contentText: updateMessage({ owner: chat.name, project: project.name, body: update.body, business }),
      senderId,
    })
  } catch (err) {
    if (!isWindowError(err)) return { status: 'failed', error: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
    const settings = await loadProjectSettings(db, accountId)
    if (!settings.template_name) {
      return { status: 'failed', error: 'The chat has been quiet for more than 24 hours, so WhatsApp needs a template. Choose one in Settings > Projects.' }
    }
    try {
      let q = db.from('message_templates').select('body_text, language').eq('account_id', accountId).eq('name', settings.template_name).eq('status', 'APPROVED')
      if (settings.template_language) q = q.eq('language', settings.template_language)
      const { data: tpl } = await q.limit(1).maybeSingle()
      if (!tpl) return { status: 'failed', error: `The template "${settings.template_name}" is not approved yet.` }
      const t = tpl as { body_text: string; language: string | null }
      let count = 0
      for (const m of t.body_text.matchAll(/\{\{(\d+)\}\}/g)) count = Math.max(count, Number(m[1]))
      const order = [firstName(chat.name), project.name, update.body.replace(/[.\s]+$/, ''), business]
      const body = Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? business))
      await sendMessageToConversation(db, accountId, {
        conversationId: chat.conversationId,
        messageType: 'template',
        templateName: settings.template_name,
        templateLanguage: settings.template_language || t.language || 'en',
        templateParams: body,
        templateMessageParams: { body },
        senderId,
      })
    } catch (e) {
      return { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }
    }
    if (update.photos.length === 0) return { status: 'sent', error: null }
    return { status: 'partly_sent', error: 'The update went as a template. WhatsApp allows the photos only after the owner replies, so send them from the chat then.' }
  }

  let failed = 0
  for (const url of update.photos) {
    try {
      await sendMessageToConversation(db, accountId, { conversationId: chat.conversationId, messageType: 'image', mediaUrl: url, senderId })
    } catch {
      failed++
    }
  }
  if (failed === 0) return { status: 'sent', error: null }
  return { status: 'partly_sent', error: `${failed} of ${update.photos.length} photos could not be sent.` }
}

/** Saves an update and sends it (unless told not to). */
export async function postUpdate(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  project: ProjectRow,
  input: { body: string; photos: string[]; stageId: string | null; send: boolean },
): Promise<{ id: string; send_status: string; error: string | null }> {
  const result = input.send
    ? await sendProjectUpdate(db, accountId, project, { body: input.body, photos: input.photos }, userId)
    : { status: 'not_sent' as const, error: null }
  const { data, error } = await db
    .from('project_updates')
    .insert({ account_id: accountId, project_id: project.id, stage_id: input.stageId, body: input.body, photos: input.photos, send_status: result.status, error: result.error, created_by: userId })
    .select('id')
    .single()
  if (error || !data) throw new Error('Could not save the update.')
  return { id: (data as { id: string }).id, send_status: result.status, error: result.error }
}

/**
 * Bills a finished stage: the GST invoice for its share of the contract,
 * sent to the owner on WhatsApp with the pay link. A stage is billed once
 * at most. Returns the invoice, or why there is none. Never throws.
 */
export async function billStage(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  project: ProjectRow,
  stages: StageRow[],
  stageId: string,
  opts: { send?: boolean } = {},
): Promise<{ invoiceId: string | null; number: string | null; sent: boolean; error: string | null; delivery?: Delivery | null }> {
  const index = stages.findIndex((s) => s.id === stageId)
  const stage = stages[index]
  const amount = stageAmount(Number(project.contract_value), stages, index)
  if (!stage || amount <= 0) return { invoiceId: null, number: null, sent: false, error: null }

  const settings = await loadInvoiceSettings(db, accountId)
  if (!settings) {
    const error = 'Set up invoices first (Settings > Invoices), so stage bills carry your company details.'
    await db.from('project_stages').update({ bill_error: error }).eq('id', stage.id)
    return { invoiceId: null, number: null, sent: false, error }
  }
  // Claim the stage first, so two clicks never make two bills.
  const now = new Date().toISOString()
  const { data: claim } = await db.from('project_stages').update({ billed_at: now, bill_error: null }).eq('id', stage.id).is('billed_at', null).select('id').maybeSingle()
  if (!claim) return { invoiceId: stage.invoice_id, number: null, sent: false, error: stage.invoice_id ? null : 'This stage is already being billed.' }

  try {
    const { data: c } = await db.from('contacts').select('name, phone, whatsapp_phone').eq('id', project.contact_id ?? '').maybeSingle()
    const owner = (c ?? { name: null, phone: null, whatsapp_phone: null }) as { name: string | null; phone: string | null; whatsapp_phone: string | null }
    const today = indiaDate()
    const inv = await issueInvoice(db, accountId, settings, {
      contactId: project.contact_id,
      customer: { name: owner.name || project.name, phone: owner.whatsapp_phone || owner.phone },
      fillFromContact: true,
      lines: [{ name: stageLineName(stage, project), hsnSac: project.hsn || null, quantity: 1, unitPrice: amount, gstRate: Number(project.gst_rate) }],
      paid: null,
      notes: `Stage bill for ${project.name}${project.site ? `, ${project.site}` : ''}: ${stage.name}.`,
      createdBy: userId,
      date: today,
      dueDate: addDays(today, Number(project.due_days)),
    })
    await db.from('project_stages').update({ invoice_id: inv.id }).eq('id', stage.id)
    // send: false: the screen sends it after "Check before sending".
    if (opts.send === false) return { invoiceId: inv.id, number: inv.number, sent: false, error: null, delivery: null }
    const sent = await sendInvoice(db, accountId, inv, userId)
    const d = sent.delivery
    const reached = d ? d.whatsapp.status === 'sent' || d.email.status === 'sent' : Boolean(sent.sent_at)
    return { invoiceId: inv.id, number: inv.number, sent: reached, error: reached ? null : sent.send_error ?? sent.email_error ?? null, delivery: d ?? null }
  } catch (err) {
    const error = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    // Give the stage back so "Bill again" can retry.
    await db.from('project_stages').update({ billed_at: null, bill_error: error }).eq('id', stage.id)
    return { invoiceId: null, number: null, sent: false, error, delivery: null }
  }
}

/** Marks a stage done, moves the next one into progress, and bills it. */
export async function completeStage(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  projectId: string,
  stageId: string,
  opts: { bill: boolean; sendBill?: boolean; update: { body: string; photos: string[]; send: boolean } | null },
) {
  const loaded = await loadProject(db, accountId, projectId)
  if (!loaded) return { error: 'Not found' as const }
  const { project, stages } = loaded
  const index = stages.findIndex((s) => s.id === stageId)
  if (index < 0) return { error: 'Not found' as const }
  const now = new Date().toISOString()
  if (stages[index].status !== 'done') {
    await db.from('project_stages').update({ status: 'done', done_at: now, started_at: stages[index].started_at ?? now }).eq('id', stageId)
    stages[index] = { ...stages[index], status: 'done', done_at: now }
    const next = stages.find((s, i) => i > index && s.status === 'pending')
    if (next && !stages.some((s) => s.status === 'in_progress')) {
      await db.from('project_stages').update({ status: 'in_progress', started_at: now }).eq('id', next.id)
    }
    if (stages.every((s) => s.status === 'done')) {
      await db.from('projects').update({ status: 'completed', updated_at: now }).eq('id', projectId)
    }
  }
  await syncStageTasks(db, accountId, userId, projectId)
  const update = opts.update?.body ? await postUpdate(db, accountId, userId, project, { ...opts.update, stageId }) : null
  const bill = opts.bill ? await billStage(db, accountId, userId, project, stages, stageId, { send: opts.sendBill !== false }) : null
  return { update, bill }
}
