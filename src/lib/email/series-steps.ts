// Adding emails to a series (migration 112): a blank one, or copies of
// existing campaigns (subject, preview text, design), appended in order.

import type { SupabaseClient } from '@supabase/supabase-js'

import { CampaignError, uuidOrNull } from './campaigns'
import { DEFAULT_DELAY_DAYS, MAX_STEPS, loadSteps, rescheduleSeries } from './series'

type Db = SupabaseClient

const STARTER_BODY = `# Hello {first_name|there},

Write your message here. Leave an empty line between paragraphs.

Thank you,
The team`

/** Campaign ids from a request body: unique, valid, at most MAX_STEPS. */
export function campaignIdList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.map(uuidOrNull).filter((x): x is string => Boolean(x)))].slice(0, MAX_STEPS)
}

async function nextPosition(db: Db, seriesId: string): Promise<{ position: number; count: number }> {
  const steps = await loadSteps(db, seriesId)
  const last = steps.length ? steps[steps.length - 1].series_position : 0
  return { position: last + 1, count: steps.length }
}

/** Copies the campaigns into the series as new emails, after the last one. */
export async function addStepsFromCampaigns(
  db: Db,
  opts: { accountId: string; userId: string; seriesId: string; campaignIds: string[]; delayDays?: number },
): Promise<string[]> {
  if (opts.campaignIds.length === 0) return []
  const { data, error } = await db
    .from('email_campaigns')
    .select('id, name, subject, preview_text, body, body_format, accent_color')
    .eq('account_id', opts.accountId)
    .in('id', opts.campaignIds)
  if (error) throw error
  const byId = new Map(((data as Record<string, unknown>[] | null) ?? []).map((c) => [c.id as string, c]))
  const sources = opts.campaignIds.map((id) => byId.get(id)).filter((c): c is Record<string, unknown> => Boolean(c))
  if (sources.length === 0) throw new CampaignError('Campaign not found.', 404)

  const { position, count } = await nextPosition(db, opts.seriesId)
  if (count + sources.length > MAX_STEPS) throw new CampaignError(`A series can have at most ${MAX_STEPS} emails.`)

  const rows = sources.map((s, i) => ({
    account_id: opts.accountId,
    created_by: opts.userId,
    status: 'series',
    series_id: opts.seriesId,
    series_position: position + i,
    series_delay_days: count + i === 0 ? 0 : (opts.delayDays ?? DEFAULT_DELAY_DAYS),
    name: String(s.name || s.subject || '').slice(0, 150),
    subject: s.subject,
    preview_text: s.preview_text,
    body: s.body,
    body_format: s.body_format,
    accent_color: s.accent_color,
  }))
  const { data: inserted, error: insError } = await db.from('email_campaigns').insert(rows).select('id')
  if (insError) throw insError
  await rescheduleSeries(db, opts.seriesId)
  return ((inserted as { id: string }[] | null) ?? []).map((r) => r.id)
}

/** A new, blank email at the end of the series. */
export async function addBlankStep(
  db: Db,
  opts: { accountId: string; userId: string; seriesId: string; delayDays?: number },
): Promise<string> {
  const { position, count } = await nextPosition(db, opts.seriesId)
  if (count >= MAX_STEPS) throw new CampaignError(`A series can have at most ${MAX_STEPS} emails.`)
  const { data, error } = await db
    .from('email_campaigns')
    .insert({
      account_id: opts.accountId,
      created_by: opts.userId,
      status: 'series',
      series_id: opts.seriesId,
      series_position: position,
      series_delay_days: count === 0 ? 0 : (opts.delayDays ?? DEFAULT_DELAY_DAYS),
      name: `Email ${count + 1}`,
      body: STARTER_BODY,
    })
    .select('id')
    .single()
  if (error || !data) throw error ?? new Error('step insert failed')
  await rescheduleSeries(db, opts.seriesId)
  return (data as { id: string }).id
}
