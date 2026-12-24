/**
 * What the "Check before sending" window shows: who gets the message, on
 * which channel, and the exact text, before anything goes out. Shared by
 * the server (which builds previews of invoices, quotations and
 * reminders) and the browser (which builds previews of templates,
 * broadcasts and emails itself).
 */

export type PreviewChannel = 'whatsapp' | 'email'

export interface PreviewPart {
  channel: PreviewChannel
  /** document: a PDF with a caption; template: an approved WhatsApp template. */
  kind: 'text' | 'document' | 'template' | 'buttons'
  /** The message exactly as the customer will read it. */
  text: string
  /** Email subject. */
  subject?: string
  /** Template header line. */
  header?: string
  /** Button labels under the message. */
  buttons?: string[]
  /** Attached file name, and a link staff can open to check it. */
  fileName?: string
  fileUrl?: string
}

export interface SendPreview {
  /** e.g. "Invoice LR/25-26/012" */
  title: string
  recipient: {
    name: string | null
    whatsapp: string | null
    email: string | null
    /** Broadcasts and campaigns: how many people get it. */
    count?: number
  }
  parts: PreviewPart[]
  /** Quotations on WhatsApp: a payment request can go too, or why it cannot. */
  payment?: { part: PreviewPart } | { reason: string }
  /** Things to know first, e.g. "No email address, so only WhatsApp." */
  notes: string[]
}

/** Puts template values in place of {{1}}, {{2}} and so on. */
export function fillTemplate(text: string | null | undefined, values: string[]): string {
  return (text ?? '').replace(/\{\{(\d+)\}\}/g, (m, n) => {
    const v = values[Number(n) - 1]
    return v === undefined || v === '' ? m : v
  })
}
