// POST /api/documents/email: emails an invoice, quotation or payment
// reminder now, from the "sent" popup. With `email`, the address is saved
// first (on the contact when it has none, and on the document).
//
// Body: { kind: "invoice" | "quotation" | "reminder", id, email? }

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { cleanEmail, emailDocument, saveCustomerEmail } from '@/lib/documents/deliver'
import { EMAIL_DOC_KINDS, type EmailDocKind } from '@/lib/documents/email-text'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const kind = body.kind as EmailDocKind
    const id = typeof body.id === 'string' ? body.id : ''
    if (!EMAIL_DOC_KINDS.includes(kind) || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Choose a document.' }, { status: 400 })
    }
    const db = supabaseAdmin()
    let to: string | null = null
    if (body.email !== undefined && body.email !== null && body.email !== '') {
      to = cleanEmail(body.email)
      if (!to) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
      if (!(await saveCustomerEmail(db, accountId, kind, id, to))) {
        return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
      }
    }
    const email = await emailDocument(db, accountId, { kind, id, userId, to, force: true })
    if (email.status === 'failed') return NextResponse.json({ error: email.detail, email }, { status: 400 })
    return NextResponse.json({ email })
  } catch (err) {
    return toErrorResponse(err)
  }
}
