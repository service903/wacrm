// ============================================================
// The "Send email" step of an automation. It goes out like a campaign
// email, from the business's mailbox with an unsubscribe link, and is
// not sent to anyone who has unsubscribed.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { renderCampaignEmail, safeColor } from '@/lib/email/campaign-render'
import {
  contactUnsubscribeToken,
  loadSender,
  oneClickUrl,
  siteBaseUrl,
  unsubscribedOf,
  unsubscribePageUrl,
} from '@/lib/email/campaigns'
import { isValidEmail, sendEmail } from '@/lib/email/resend'
import { isFeatureEnabled } from '@/lib/features/features'

/** Returns a line for the log; throws when the email could not be sent. */
export async function sendAutomationEmail(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  message: { subject: string; body: string; bodyFormat?: 'markup' | 'html' },
  /** Gets the email service's id, to follow delivery and opens. */
  onSent?: (emailId: string) => void,
): Promise<string> {
  if (!message.subject.trim() || !message.body.trim()) throw new Error('The email needs a subject and a message.')
  if (!(await isFeatureEnabled(db, accountId, 'email_marketing'))) {
    throw new Error('Email marketing is switched off for this plan.')
  }
  const { data } = await db
    .from('contacts')
    .select('name, email, company')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle()
  const contact = data as { name?: string | null; email?: string | null; company?: string | null } | null
  const email = contact?.email?.trim().toLowerCase() ?? ''
  if (!isValidEmail(email)) throw new Error('The contact has no email address.')
  if ((await unsubscribedOf(db, accountId, [email])).has(email)) return 'not sent: they unsubscribed'

  const base = siteBaseUrl()
  if (!base) throw new Error('Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.')
  const sender = await loadSender(db, accountId)
  const token = contactUnsubscribeToken(contactId)
  const rendered = renderCampaignEmail({
    subject: message.subject,
    previewText: '',
    body: message.body,
    bodyFormat: message.bodyFormat ?? 'markup',
    accentColor: safeColor(null),
    sender,
    recipient: { name: contact?.name ?? '', email, company: contact?.company },
    unsubscribeUrl: unsubscribePageUrl(base, token),
  })
  const emailId = await sendEmail({
    fromName: sender.fromName,
    fromAddress: sender.fromAddress,
    to: email,
    replyTo: sender.replyTo,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: {
      'List-Unsubscribe': `<${oneClickUrl(base, token)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })
  onSent?.(emailId)
  return 'email sent'
}
