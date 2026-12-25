// /api/quotations/[id]/proforma (migration 127)
//   GET                 open the proforma PDF; an agent's first open numbers it
//   POST { preview }    what sending it would send (agent+)
//   POST                send it (agent+)

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { InvoiceError } from '@/lib/invoices/issue'
import { previewProforma, sendProforma } from '@/lib/quotations/proforma'
import { assignProforma, ensureProformaPdf, QUOTE_COLUMNS, type QuotationRow } from '@/lib/quotations/quotes'
import { privateFileUrl } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function load(accountId: string, id: string): Promise<QuotationRow | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin().from('quotations').select(QUOTE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as QuotationRow | null) ?? null
}

const notFound = () => NextResponse.json({ error: 'Quotation not found.' }, { status: 404 })

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    let quote = await load(accountId, id)
    if (!quote) return notFound()
    if (!quote.proforma_number) {
      await requireRole('agent')
      quote = await assignProforma(supabaseAdmin(), accountId, quote)
    }
    const path = await ensureProformaPdf(supabaseAdmin(), accountId, quote)
    return NextResponse.redirect(new URL(privateFileUrl(path), request.url), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const quote = await load(accountId, id)
    if (!quote) return notFound()
    const db = supabaseAdmin()
    if (body.preview === true) return NextResponse.json({ preview: await previewProforma(db, accountId, quote) })
    return NextResponse.json(await sendProforma(db, accountId, quote, userId))
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
