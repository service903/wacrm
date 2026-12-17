/**
 * The "Message after submission" of a CRM-built WhatsApp form.
 *
 * Sent by the CRM (not the Meta Flow) as a plain text reply right after
 * the customer submits, so the 24 hour window is open and changing the
 * text needs no republish. The webhook calls this once per submission:
 * a replayed delivery stops before it.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import type { FormAnswer } from '@/lib/whatsapp/forms'

/** WhatsApp's text message limit. */
const MAX_TEXT = 4096

/**
 * Fill the placeholders:
 *   {{name}}       the contact's name, or "there"
 *   {{form}}       the form's name
 *   {{field_key}}  the customer's answer to that question (blank if none)
 * Unknown placeholders are left out, never sent as braces.
 */
export function fillThankYou(
  template: string,
  vars: { contactName: string | null; formName: string | null; answers: FormAnswer[] },
): string {
  const answers = new Map(vars.answers.map((a) => [a.key.toLowerCase(), a.value]))
  const name = vars.contactName?.trim() || 'there'
  const form = vars.formName?.trim() || 'your form'
  const text = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, raw: string) => {
    const key = raw.toLowerCase()
    if (key === 'name') return name
    if (key === 'form') return form
    return answers.get(key) ?? ''
  })
  return text
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, MAX_TEXT)
}

/** Send the thank-you message. Never throws: the submission is already saved. */
export async function sendFormThankYou(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    template: string | null
    contactName: string | null
    formName: string | null
    answers: FormAnswer[]
  },
): Promise<boolean> {
  const template = args.template?.trim()
  if (!template) return false
  const text = fillThankYou(template, args)
  if (!text) return false
  try {
    await sendMessageToConversation(db, args.accountId, {
      conversationId: args.conversationId,
      messageType: 'text',
      contentText: text,
      senderId: null,
    })
    return true
  } catch (err) {
    console.error('[forms] thank-you message failed:', err)
    return false
  }
}
