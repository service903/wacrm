// ============================================================
// Trying out one campaign message on yourself, exactly as it stands on
// the screen. It is not counted in the campaign's results.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { engineSendTemplate } from '@/lib/automations/meta-send'
import { fetchTaggedContactIds } from '@/lib/broadcast-audience'
import { findExistingContact } from '@/lib/contacts/dedupe'
import { escapeHtml, renderCampaignEmail, safeColor } from '@/lib/email/campaign-render'
import { loadSender, siteBaseUrl } from '@/lib/email/campaigns'
import { isValidEmail, sendEmail } from '@/lib/email/resend'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'

import { JourneyError, checkChannels, optOutTagIds } from './journeys'
import { fillWords, stepProblem, type StepInput } from './plan'

export async function sendStepTest(
  db: SupabaseClient,
  opts: { accountId: string; userId: string; step: StepInput; to: string; sample: { name: string; company: string } },
): Promise<void> {
  const { accountId, userId, step, sample } = opts
  const to = opts.to.trim()
  const problem = stepProblem(step)
  if (problem) throw new JourneyError(`This message is not ready: ${problem}.`)

  if (step.channel === 'email') {
    if (!isValidEmail(to)) throw new JourneyError('Enter one email address to send the test to.')
    await checkChannels(db, accountId, [step])
    const sender = await loadSender(db, accountId)
    const rendered = renderCampaignEmail({
      subject: fillWords(step.subject, sample),
      previewText: '',
      body: fillWords(step.body, sample, step.body_format === 'html' ? escapeHtml : undefined),
      bodyFormat: step.body_format,
      accentColor: safeColor(null),
      sender,
      recipient: { name: sample.name, email: to, company: sample.company },
      unsubscribeUrl: `${siteBaseUrl() ?? ''}/unsubscribe/test`,
    })
    await sendEmail({
      fromName: sender.fromName,
      fromAddress: sender.fromAddress,
      to,
      replyTo: sender.replyTo,
      subject: `[Test] ${rendered.subject}`,
      text: rendered.text,
      html: rendered.html,
    })
    return
  }

  if (to.replace(/\D/g, '').length < 8) {
    throw new JourneyError('Enter the WhatsApp number with its country code, for example +91 98765 43210.')
  }
  await checkChannels(db, accountId, [step])
  const contact = await findExistingContact(db, accountId, to)
  if (!contact) {
    throw new JourneyError('No contact has this number. Save it in Contacts first, then send the test.')
  }
  if ((await fetchTaggedContactIds(db, await optOutTagIds(db, accountId))).has(contact.id)) {
    throw new JourneyError('This contact has opted out of messages.')
  }
  const words = { name: contact.name, company: contact.company as string | null | undefined }
  const conversation = await findOrCreateConversationRow(db, accountId, contact.id, userId)
  try {
    await engineSendTemplate({
      accountId,
      userId,
      conversationId: conversation.id,
      contactId: contact.id,
      templateName: step.template_name as string,
      language: step.template_language ?? undefined,
      params: step.template_params.map((p) => fillWords(p, words)),
    })
  } catch (err) {
    throw new JourneyError(`WhatsApp did not accept the test: ${err instanceof Error ? err.message : String(err)}`, 502)
  }
}
