// The email that goes with a document (invoice, quotation or payment
// reminder) when it is also sent by email. Pure: no database, so it can be
// tested. The PDF is attached by the sender.

export type EmailDocKind = 'invoice' | 'quotation' | 'reminder'
export const EMAIL_DOC_KINDS: readonly EmailDocKind[] = ['invoice', 'quotation', 'reminder']

export interface DocumentEmailInput {
  kind: EmailDocKind
  /** "Tax Invoice", "Invoice", "Bill of Supply" or "Quotation". */
  title: string
  number: string
  /** YYYY-MM-DD */
  date: string
  /** Paise. */
  total: number
  customerName: string
  business: string
  /** Invoices: unpaid, paid or cancelled. */
  status?: string
  /** YYYY-MM-DD: invoice due date, or the date a quotation is valid until. */
  dueOrValid?: string | null
  payLink?: string | null
  /** Quotations that have to be signed: the private signing page. */
  signLink?: string | null
  /** Quotations: what it is for, from its lines. */
  service?: string | null
  /** Hex brand colour for the link. */
  color?: string | null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 2026-12-15 -> 15 Dec 2026 */
export function emailDate(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  if (!m) return d
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}

/** Paise -> 1,23,456.50 (Indian grouping, paise only when present). */
export function rupees(paise: number): string {
  const neg = paise < 0
  const abs = Math.abs(Math.round(paise))
  const whole = Math.floor(abs / 100)
  const p = abs % 100
  const s = String(whole)
  const last3 = s.slice(-3)
  const rest = s.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3
  return `${neg ? '-' : ''}${grouped}${p ? `.${String(p).padStart(2, '0')}` : ''}`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function firstName(name: string): string {
  const n = name.trim().replace(/^(mr|mrs|ms|dr|prof)\.?\s+/i, '')
  return n.split(/\s+/)[0] || ''
}

/** Subject, plain text and HTML for the document email. */
export function documentEmail(d: DocumentEmailInput): { subject: string; text: string; html: string } {
  const amount = `₹${rupees(d.total)}`
  const kindWord = d.title.toLowerCase().replace('tax invoice', 'invoice')
  const greet = firstName(d.customerName) ? `Dear ${firstName(d.customerName)},` : 'Dear Customer,'
  const lines: string[] = []
  const facts: [string, string][] = [[`${d.title} no.`, d.number], ['Date', emailDate(d.date)], ['Amount', amount]]
  let subject: string
  let linkLabel = 'View and pay'

  if (d.kind === 'quotation') {
    subject = `Quotation ${d.number} from ${d.business}`
    lines.push(
      d.service
        ? `Thank you for your enquiry. Please find attached our quotation ${d.number} for ${d.service}, amount ${amount}.`
        : `Thank you for your enquiry. Please find attached our quotation ${d.number} for ${amount}.`,
    )
    if (d.service) facts.splice(2, 0, ['Service', d.service])
    if (d.dueOrValid) {
      lines.push(`The prices in this quotation are valid until ${emailDate(d.dueOrValid)}.`)
      facts.push(['Valid until', emailDate(d.dueOrValid)])
    }
    lines.push(
      d.signLink
        ? 'To accept it, please open the link below, read it and sign with your finger or mouse. If you have any questions, simply reply to this email.'
        : 'To go ahead, or if you have any questions, simply reply to this email.',
    )
    linkLabel = 'Review and sign'
  } else if (d.kind === 'reminder') {
    subject = `Payment reminder: ${kindWord} ${d.number} for ${amount}`
    const due = d.dueOrValid ? ` was due on ${emailDate(d.dueOrValid)}` : ' is due'
    lines.push(`This is a gentle reminder that ${kindWord} ${d.number} for ${amount}${due}. A copy is attached.`)
    if (d.dueOrValid) facts.push(['Due date', emailDate(d.dueOrValid)])
    if (d.payLink) lines.push('You can see the invoice and pay online using the link below.')
    lines.push('If you have already paid, thank you, and please reply with the payment details so we can update our records.')
  } else if (d.status === 'paid') {
    subject = `${d.title} ${d.number} from ${d.business} (paid)`
    lines.push(`Thank you for your payment. Please find attached ${kindWord} ${d.number} for ${amount}, marked as paid.`)
    facts.push(['Status', 'Paid'])
    linkLabel = ''
  } else if (d.status === 'cancelled') {
    subject = `${d.title} ${d.number} from ${d.business} (cancelled)`
    lines.push(`Please note that ${kindWord} ${d.number} has been cancelled. A copy is attached for your records.`)
    facts.push(['Status', 'Cancelled'])
    linkLabel = ''
  } else {
    subject = `${d.title} ${d.number} from ${d.business}`
    lines.push(`Please find attached ${kindWord} ${d.number} for ${amount}.`)
    if (d.dueOrValid) {
      lines.push(`Kindly pay by ${emailDate(d.dueOrValid)}.`)
      facts.push(['Due date', emailDate(d.dueOrValid)])
    }
    if (d.payLink) lines.push('You can see it and pay online using the link below.')
  }
  const link = d.kind === 'quotation' ? d.signLink : d.payLink
  const showLink = Boolean(linkLabel && link)
  const closing = d.kind === 'quotation' ? 'We look forward to working with you.' : 'If you have any questions, simply reply to this email.'

  const text = [
    greet,
    lines.join('\n\n'),
    facts.map(([k, v]) => `${k}: ${v}`).join('\n'),
    showLink ? `${linkLabel}: ${link}` : '',
    closing,
    `Regards,\n${d.business}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const color = d.color && /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#0b3d5c'
  const html = [
    `<p>${esc(greet)}</p>`,
    ...lines.map((l) => `<p>${esc(l)}</p>`),
    `<table><tbody>${facts.map(([k, v]) => `<tr><td style="width:40%">${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`).join('')}</tbody></table>`,
    showLink ? `<p><a href="${esc(link!)}" style="color:${color}"><strong>${esc(linkLabel)}${d.kind === 'quotation' ? '' : ` ${esc(amount)}`}</strong></a></p>` : '',
    `<p>${esc(closing)}</p>`,
    `<p>Regards,<br>${esc(d.business)}</p>`,
  ]
    .filter(Boolean)
    .join('')

  return { subject: subject.slice(0, 200), text, html }
}
