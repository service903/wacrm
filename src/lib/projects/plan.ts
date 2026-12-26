/**
 * Construction projects (migration 107): the parts that are safe in the
 * browser. Checking a project and its stage payment plan, the amount
 * billed at each stage, progress, and the update template.
 */

export type ProjectKind = 'general' | 'service' | 'manufacturing' | 'event' | 'treatment' | 'house' | 'flat' | 'renovation' | 'commercial' | 'other'
export const PROJECT_KINDS: ProjectKind[] = ['general', 'service', 'manufacturing', 'event', 'treatment', 'house', 'flat', 'renovation', 'commercial', 'other']

export type ProjectStatus = 'active' | 'on_hold' | 'completed'
export const PROJECT_STATUSES: ProjectStatus[] = ['active', 'on_hold', 'completed']

export type StageStatus = 'pending' | 'in_progress' | 'done'

export const PROJECT_GST_RATES = [0, 1, 5, 12, 18, 28]

export interface StageInput {
  id?: string
  name: string
  percent: number
  /** Who does the stage, and by when (migration 117). */
  assigned_to?: string | null
  due_date?: string | null
}

export interface ProjectInput {
  name: string
  site: string
  kind: ProjectKind
  /** Paise, GST included. */
  contract_value: number
  gst_rate: number
  hsn: string
  due_days: number
  status: ProjectStatus
  start_date: string | null
  notes: string
  contact_id: string | null
  owner_phone: string
  owner_name: string
  deal_id: string | null
  stages: StageInput[]
}

/** Ready made payment plans. Each adds up to 100%. */
export const STAGE_PRESETS: Record<ProjectKind, StageInput[]> = {
  general: [
    { name: 'Advance', percent: 30 },
    { name: 'Work in progress', percent: 40 },
    { name: 'Delivery', percent: 30 },
  ],
  service: [
    { name: 'Advance', percent: 25 },
    { name: 'Documents and details collected', percent: 0 },
    { name: 'Work completed', percent: 50 },
    { name: 'Handover', percent: 25 },
  ],
  manufacturing: [
    { name: 'Order and advance', percent: 40 },
    { name: 'Material purchase', percent: 0 },
    { name: 'Production', percent: 30 },
    { name: 'Quality check', percent: 0 },
    { name: 'Delivery', percent: 30 },
  ],
  event: [
    { name: 'Booking', percent: 25 },
    { name: 'Planning', percent: 0 },
    { name: 'Preparation', percent: 25 },
    { name: 'Event day', percent: 50 },
  ],
  treatment: [
    { name: 'Consultation and plan', percent: 30 },
    { name: 'Treatment sessions', percent: 40 },
    { name: 'Review and finish', percent: 30 },
  ],
  house: [
    { name: 'Agreement and advance', percent: 10 },
    { name: 'Foundation', percent: 15 },
    { name: 'Plinth and ground floor columns', percent: 15 },
    { name: 'Ground floor roof slab', percent: 15 },
    { name: 'First floor roof slab', percent: 15 },
    { name: 'Brickwork and plastering', percent: 15 },
    { name: 'Flooring, painting and handover', percent: 15 },
  ],
  flat: [
    { name: 'Booking', percent: 10 },
    { name: 'Sale agreement', percent: 10 },
    { name: 'Foundation', percent: 15 },
    { name: 'Structure complete', percent: 25 },
    { name: 'Brickwork and plastering', percent: 15 },
    { name: 'Finishing', percent: 15 },
    { name: 'Handover and registration', percent: 10 },
  ],
  renovation: [
    { name: 'Advance', percent: 50 },
    { name: 'Work in progress', percent: 0 },
    { name: 'Completion and handover', percent: 50 },
  ],
  commercial: [
    { name: 'Mobilisation advance', percent: 10 },
    { name: 'Foundation', percent: 20 },
    { name: 'Structure', percent: 30 },
    { name: 'Roofing and cladding', percent: 20 },
    { name: 'Flooring and handover', percent: 20 },
  ],
  other: [
    { name: 'Advance', percent: 30 },
    { name: 'Completion', percent: 70 },
  ],
}

/** Rs 1,000 crore is plenty for one project. */
const MAX_VALUE = 100_000_000_000
const UUID_RE = /^[0-9a-f-]{36}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const longText = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '')

function isDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export function parseProject(body: unknown): ProjectInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const name = text(b.name, 80)
  if (!name) return { error: 'Enter a name for the project, for example "Jacob Varghese, house at Angamaly".' }
  const kind = PROJECT_KINDS.includes(b.kind as ProjectKind) ? (b.kind as ProjectKind) : 'general'
  const status = PROJECT_STATUSES.includes(b.status as ProjectStatus) ? (b.status as ProjectStatus) : 'active'
  const value = Math.round(Number(b.contract_value ?? 0))
  if (!Number.isFinite(value) || value < 0 || value > MAX_VALUE) return { error: 'Enter a valid contract value.' }
  const gst = Number(b.gst_rate ?? 18)
  const dueDays = Math.round(Number(b.due_days ?? 7))
  if (!Number.isFinite(dueDays) || dueDays < 0 || dueDays > 90) return { error: 'Days to pay must be between 0 and 90.' }

  const contactId = typeof b.contact_id === 'string' && UUID_RE.test(b.contact_id) ? b.contact_id : null
  const ownerPhone = text(b.owner_phone, 20)
  if (!contactId && !ownerPhone) return { error: "Enter the owner's WhatsApp number." }

  const stages: StageInput[] = []
  for (const raw of Array.isArray(b.stages) ? b.stages.slice(0, 30) : []) {
    const r = (raw ?? {}) as Record<string, unknown>
    const n = text(r.name, 60)
    const percent = Math.round(Number(r.percent ?? 0) * 100) / 100
    if (!n && !percent) continue
    if (!n) return { error: 'Every stage needs a name.' }
    if (!(percent >= 0 && percent <= 100)) return { error: `The share for ${n} must be between 0 and 100%.` }
    stages.push({
      ...(typeof r.id === 'string' && UUID_RE.test(r.id) ? { id: r.id } : {}),
      name: n,
      percent,
      // Only when sent, so a save that does not mention them keeps them.
      ...('assigned_to' in r ? { assigned_to: typeof r.assigned_to === 'string' && UUID_RE.test(r.assigned_to) ? r.assigned_to : null } : {}),
      ...('due_date' in r ? { due_date: isDate(r.due_date) ? r.due_date : null } : {}),
    })
  }
  if (stages.length === 0) return { error: 'Add at least one stage, for example "Foundation".' }
  const sum = percentSum(stages)
  if (value > 0 && sum !== 100) return { error: `The stage shares add up to ${sum}%. They must add up to 100%.` }

  return {
    name,
    site: text(b.site, 120),
    kind,
    contract_value: value,
    gst_rate: PROJECT_GST_RATES.includes(gst) ? gst : 18,
    hsn: text(b.hsn, 8).replace(/\D/g, ''),
    due_days: dueDays,
    status,
    start_date: isDate(b.start_date) ? b.start_date : null,
    notes: longText(b.notes, 1000),
    contact_id: contactId,
    owner_phone: ownerPhone,
    owner_name: text(b.owner_name, 100),
    deal_id: typeof b.deal_id === 'string' && UUID_RE.test(b.deal_id) ? b.deal_id : null,
    stages,
  }
}

export function percentSum(stages: { percent: number }[]): number {
  return Math.round(stages.reduce((s, x) => s + Number(x.percent || 0), 0) * 100) / 100
}

/**
 * What one stage bills, in paise: the contract times its share, in whole
 * rupees. The last stage that bills takes whatever rounding left over, so
 * the stages add up to the contract exactly.
 */
export function stageAmount(contract: number, stages: { percent: number }[], index: number): number {
  const p = Number(stages[index]?.percent || 0)
  if (!(contract > 0) || !(p > 0)) return 0
  const share = (x: number) => Math.round((contract * x) / 100 / 100) * 100
  let last = -1
  stages.forEach((s, i) => {
    if (Number(s.percent) > 0) last = i
  })
  if (index !== last) return share(p)
  const before = stages.slice(0, index).reduce((s, x) => s + share(Number(x.percent || 0)), 0)
  return Math.max(0, contract - before)
}

/** Percent of the work done: the shares of the stages done, or the count when nothing bills. */
export function progressPercent(stages: { percent: number; status: StageStatus }[]): number {
  if (stages.length === 0) return 0
  const billing = percentSum(stages)
  if (billing > 0) return Math.round(stages.filter((s) => s.status === 'done').reduce((t, s) => t + Number(s.percent || 0), 0))
  return Math.round((stages.filter((s) => s.status === 'done').length / stages.length) * 100)
}

/** The stage being worked on: the first in progress, else the first not done. */
export function currentStageIndex(stages: { status: StageStatus }[]): number {
  const i = stages.findIndex((s) => s.status === 'in_progress')
  return i >= 0 ? i : stages.findIndex((s) => s.status !== 'done')
}

/** Invoice line for a stage bill. */
export function stageLineName(stage: { name: string; percent: number }, project: { name: string }): string {
  return `${stage.name} (${Number(stage.percent)}%), ${project.name}`.slice(0, 200)
}

export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

/** The plain WhatsApp message for an update (inside the 24 hour window). */
export function updateMessage(v: { owner: string | null; project: string; body: string; business: string }): string {
  return `Hi ${firstName(v.owner)}, an update on ${v.project}:\n\n${v.body.trim()}\n\n${v.business}`.trim()
}

export const PROJECT_TEMPLATE_NAME = 'project_update'

/** Variables, in order: 1 owner's first name, 2 project, 3 the update, 4 business name. */
export const PROJECT_TEMPLATE_BODY =
  'Dear {{1}},\n\nHere is an update on {{2}}: {{3}}.\n\nSent by {{4}}.\n\nReply to this message to see the site photos or ask any questions.'

export const PROJECT_TEMPLATE_SAMPLES = ['Jacob', 'your house at Angamaly', 'the ground floor roof slab was concreted today', 'Skyline Builders']

export function projectTemplatePayload() {
  return {
    name: PROJECT_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: PROJECT_TEMPLATE_BODY,
    sample_values: { body: PROJECT_TEMPLATE_SAMPLES },
  }
}
