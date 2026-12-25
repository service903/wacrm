import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
} from '@/lib/automations/engine'
import { runDueSchedules } from '@/lib/automations/schedule'
import { runDueBroadcasts } from '@/lib/whatsapp/broadcast-scheduled'
import { runDueJourneys } from '@/lib/journeys/journeys'
import type { AutomationContext } from '@/lib/automations/engine'
import { sendDueCartReminders } from '@/lib/stores/process'
import { sendDueTaskReminders } from '@/lib/tasks/tasks'
import { runAppointmentReminders } from '@/lib/appointments/appointments'
import { runDueCampaigns } from '@/lib/email/campaigns'
import { runDueSeries } from '@/lib/email/series'
import { runPaymentReminders } from '@/lib/invoices/reminders'
import { runQuotationFollowups } from '@/lib/quotations/followup'
import { runComplianceReminders } from '@/lib/compliance/reminders'
import { runNewsSends } from '@/lib/news/news'
import { runExamSends } from '@/lib/school/results'
import { runAbsenceAlerts } from '@/lib/school/absence'
import { runFeeSchedules } from '@/lib/school/fees'
import { runDealStatusUpdates } from '@/lib/deals/status'
import { runDocumentReminders } from '@/lib/documents/checklists'
import { runReviewReminders, runReviewRequests } from '@/lib/reviews/reviews'
import { runDailySummaries } from '@/lib/summary/daily-summary'

export const maxDuration = 60

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) - requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Close out wait_for_reply runs whose 24h reply window lapsed. The
  // webhook already refuses to resume them; this just settles their
  // status and explains the outcome on the log.
  const expired = await expireAwaitingReplies()
  const requeued = await requeueStalledExecutions()
  // Online store abandoned cart reminders whose wait is over (migration
  // 075). Rides on this job so no extra schedule has to be set up.
  const cartReminders = await sendDueCartReminders().catch((err) => {
    console.error('[stores] cart reminders failed:', err)
    return 0
  })

  const admin = supabaseAdmin()
  // Task reminders (migration 080), on the same schedule.
  const taskReminders = await sendDueTaskReminders(admin).catch((err) => {
    console.error('[tasks] reminders failed:', err)
    return 0
  })
  // Appointment alerts and WhatsApp reminders (migration 081).
  const appointmentReminders = await runAppointmentReminders(admin).catch((err) => {
    console.error('[appointments] reminders failed:', err)
    return 0
  })
  // Email campaigns (migration 082): start scheduled ones, keep sending
  // the rest. Bounded so the automation work below still gets its turn.
  const campaignEmails = await runDueCampaigns(admin, 25_000).catch((err) => {
    console.error('[campaigns] cron failed:', err)
    return 0
  })
  // Email series (migration 112): enrol new list members, send due steps.
  const seriesEmails = await runDueSeries(admin, 10_000).catch((err) => {
    console.error('[series] cron failed:', err)
    return 0
  })

  // Daily owner summary (090), Google review requests (088).
  const dailySummaries = await runDailySummaries(admin).catch((err) => {
    console.error('[cron] daily summaries failed:', err)
    return 0
  })
  const reviewRequests = await runReviewRequests(admin).catch((err) => {
    console.error('[cron] review requests failed:', err)
    return 0
  })
  await runReviewReminders(admin).catch((err) => {
    console.error('[cron] review reminders failed:', err)
  })
  const documentReminders = await runDocumentReminders(admin).catch((err) => {
    console.error('[cron] document reminders failed:', err)
    return 0
  })
  const dealUpdates = await runDealStatusUpdates(admin).catch((err) => {
    console.error('[cron] deal status updates failed:', err)
    return 0
  })
  // Payment reminders for unpaid invoices (migration 085).
  const paymentReminders = await runPaymentReminders(admin).catch((err) => {
    console.error('[reminders] cron failed:', err)
    return 0
  })
  // Follow-up reminders to the team for open quotations (migration 114).
  const quoteFollowups = await runQuotationFollowups(admin).catch((err) => {
    console.error('[quotations] follow-up cron failed:', err)
    return 0
  })
  // Compliance reminders for tax clients (migration 095).
  const complianceReminders = await runComplianceReminders(admin).catch((err) => {
    console.error('[compliance] cron failed:', err)
    return 0
  })
  // News and updates whose time has come (migration 098).
  const newsSends = await runNewsSends(admin).catch((err) => {
    console.error('[news] cron failed:', err)
    return 0
  })
  // Exam progress cards being sent to parents (migration 103).
  const examSends = await runExamSends(admin).catch((err) => {
    console.error('[exams] cron failed:', err)
    return 0
  })
  // Absence alerts to parents (migration 104).
  const absenceAlerts = await runAbsenceAlerts(admin).catch((err) => {
    console.error('[absence] cron failed:', err)
    return 0
  })
  // School fee bills whose date has come (migration 105).
  const feeInvoices = await runFeeSchedules(admin).catch((err) => {
    console.error('[fees] cron failed:', err)
    return 0
  })

  // Time based automations (migration 116). Queued just before the drain
  // below, so they start on this same pass.
  const scheduledRuns = await runDueSchedules(admin).catch((err) => {
    console.error('[automations] schedules failed:', err)
    return 0
  })

  // Broadcasts scheduled for later, a part at a time so this job ends in
  // good time.
  const broadcastMessages = await runDueBroadcasts(admin, 15_000).catch((err) => {
    console.error('[broadcasts] scheduled sends failed:', err)
    return 0
  })

  // Campaigns (migration 122).
  const campaignMessages = await runDueJourneys(admin, 10_000).catch((err) => {
    console.error('[journeys] cron failed:', err)
    return 0
  })

  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ processed: 0, expired, requeued, cartReminders, taskReminders, appointmentReminders, campaignEmails, seriesEmails, paymentReminders, complianceReminders, newsSends, examSends, absenceAlerts, feeInvoices, dealUpdates, documentReminders, reviewRequests, dailySummaries, quoteFollowups, scheduledRuns, broadcastMessages, campaignMessages })

  let processed = 0
  for (const row of due) {
    if (!(await claimPendingExecution(row.id as string))) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      parked_step_id: (row.parked_step_id as string | null) ?? null,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, expired, requeued, cartReminders, taskReminders, appointmentReminders, campaignEmails, seriesEmails, paymentReminders, complianceReminders, newsSends, examSends, absenceAlerts, feeInvoices, dealUpdates, documentReminders, reviewRequests, dailySummaries, quoteFollowups, scheduledRuns, broadcastMessages, campaignMessages })
}
