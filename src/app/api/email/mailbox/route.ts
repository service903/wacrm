// ============================================================
// /api/email/mailbox (migration 078)
//   GET   the business's CRM mailbox (any member), created on first use
//   PUT   { local_part?, display_name?, signature? }  (admin)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { isValidLocalPart, mailboxAddress, mailDomain, slugifyLocalPart } from '@/lib/email/mailbox'
import { emailConfigured } from '@/lib/email/resend'
import { getOrCreateMailbox, MAILBOX_COLUMNS, type Mailbox } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'

function present(m: Mailbox) {
  const domain = mailDomain()
  return {
    configured: emailConfigured(),
    local_part: m.local_part,
    address: domain ? mailboxAddress(m.local_part, domain) : null,
    /** What customers see as the sender (custom address, else the mailbox). */
    sender: m.from_address || (domain ? mailboxAddress(m.local_part, domain) : null),
    domain,
    display_name: m.display_name,
    signature: m.signature,
  }
}

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const mailbox = await getOrCreateMailbox(supabaseAdmin(), accountId)
    return NextResponse.json(present(mailbox))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    await getOrCreateMailbox(db, accountId)

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof body.local_part === 'string') {
      const local = slugifyLocalPart(body.local_part)
      if (!isValidLocalPart(local)) {
        return NextResponse.json(
          { error: 'Use 1 to 40 letters, numbers, dots or hyphens, starting and ending with a letter or number.' },
          { status: 400 },
        )
      }
      update.local_part = local
    }
    if (typeof body.display_name === 'string') update.display_name = body.display_name.replace(/[\r\n"<>]/g, ' ').trim().slice(0, 80)
    if (typeof body.signature === 'string') update.signature = body.signature.slice(0, 2000)

    const { data, error } = await db
      .from('email_mailboxes')
      .update(update)
      .eq('account_id', accountId)
      .select(MAILBOX_COLUMNS)
      .single()
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'That address is taken. Try another.' }, { status: 409 })
    }
    if (error || !data) throw error ?? new Error('mailbox update failed')
    return NextResponse.json(present(data as Mailbox))
  } catch (err) {
    return toErrorResponse(err)
  }
}
