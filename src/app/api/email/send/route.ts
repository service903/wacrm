// ============================================================
// /api/email/send (migration 078)
//   POST { to, cc?, bcc?, subject, body, body_html?, thread_id?, contact_id?,
//          invoice_id?, quotation_id?, uploads?: [{ path, filename, content_type }] }
//   Sends from the business's CRM mailbox (agent+). With thread_id it
//   is a reply in that conversation; otherwise a new one starts.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { EmailError } from '@/lib/email/resend'
import { sendThreadEmail } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`email:${userId}`, RATE_LIMITS.email)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const { data: auth } = await supabase.auth.getUser()
    const uploads = Array.isArray(body.uploads)
      ? (body.uploads as Record<string, unknown>[]).slice(0, 10).map((u) => ({
          path: String(u.path ?? ''),
          filename: String(u.filename ?? ''),
          contentType: typeof u.content_type === 'string' ? u.content_type : undefined,
        }))
      : []

    try {
      const result = await sendThreadEmail(supabaseAdmin(), {
        accountId,
        userId,
        userEmail: auth.user?.email ?? null,
        threadId: uuid(body.thread_id),
        to: (body.to as string | string[]) ?? '',
        cc: (body.cc as string | string[]) ?? '',
        bcc: (body.bcc as string | string[]) ?? '',
        subject: typeof body.subject === 'string' ? body.subject : '',
        body: typeof body.body === 'string' ? body.body : '',
        html: typeof body.body_html === 'string' ? body.body_html : null,
        contactId: uuid(body.contact_id),
        invoiceId: uuid(body.invoice_id),
        quotationId: uuid(body.quotation_id),
        uploads,
      })
      if (result.error) return NextResponse.json(result, { status: 502 })
      return NextResponse.json(result)
    } catch (err) {
      if (err instanceof EmailError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
