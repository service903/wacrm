// ============================================================
// /api/email/series/[id]/steps/[stepId] (migration 112)
//   PATCH   { delay_days? , move?: 'up' | 'down' }           (agent+)
//   DELETE  removes the email from the series; its results go too.
//           People waiting for it move on to the next one.   (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CampaignError, uuidOrNull } from '@/lib/email/campaigns'
import { loadSeries, loadSteps, parseDelayDays, renumberSteps, rescheduleSeries } from '@/lib/email/series'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string; stepId: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const p = await params
    const id = uuidOrNull(p.id)
    const stepId = uuidOrNull(p.stepId)
    if (!id || !stepId) return notFound()
    const body = await readJson(request)
    const db = supabaseAdmin()
    await loadSeries(db, accountId, id)
    const steps = await loadSteps(db, id)
    const index = steps.findIndex((s) => s.id === stepId)
    if (index < 0) return notFound()

    let changed = false
    if (body.delay_days !== undefined) {
      const delay = parseDelayDays(body.delay_days)
      const { error } = await db.from('email_campaigns').update({ series_delay_days: delay }).eq('id', stepId)
      if (error) throw error
      changed = true
    }
    if (body.move === 'up' || body.move === 'down') {
      const other = steps[body.move === 'up' ? index - 1 : index + 1]
      if (other) {
        await renumberSteps(db, id)
        const fresh = await loadSteps(db, id)
        const a = fresh.find((s) => s.id === stepId)
        const b = fresh.find((s) => s.id === other.id)
        if (a && b) {
          await db.from('email_campaigns').update({ series_position: b.series_position }).eq('id', a.id)
          await db.from('email_campaigns').update({ series_position: a.series_position }).eq('id', b.id)
        }
        changed = true
      }
    } else if (body.move !== undefined) {
      throw new CampaignError('Unknown move.')
    }
    if (!changed) throw new CampaignError('Nothing to change.')

    await rescheduleSeries(db, id)
    return NextResponse.json({ ok: true })
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const p = await params
    const id = uuidOrNull(p.id)
    const stepId = uuidOrNull(p.stepId)
    if (!id || !stepId) return notFound()
    const db = supabaseAdmin()
    await loadSeries(db, accountId, id)
    const { data, error } = await db
      .from('email_campaigns')
      .delete()
      .eq('id', stepId)
      .eq('series_id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    await renumberSteps(db, id)
    await rescheduleSeries(db, id)
    return NextResponse.json({ ok: true })
  })
}
