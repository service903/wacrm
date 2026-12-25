// /api/invoices/[id]/receipt (migration 128)
//   GET                 open the receipt PDF; an agent's first open numbers it
//   POST { preview }    what sending it would send (agent+)
//   POST                send it (agent+)

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { INVOICE_COLUMNS, InvoiceError, type InvoiceRow } from '@/lib/invoices/issue'
import { assignReceipt, previewReceipt, sendReceipt } from '@/lib/invoices/receipt'
import { ensureReceiptPdf } from '@/lib/invoices/receipt-pdf'
import { privateFileUrl } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function load(accountId: string, id: string): Promise<InvoiceRow | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin().from('invoices').select(INVOICE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as InvoiceRow | null) ?? null
}

const notFound = () => NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    let invoice = await load(accountId, id)
    if (!invoice) return notFound()
    if (!invoice.receipt_number || invoice.status !== 'paid') {
      await requireRole('agent')
      invoice = await assignReceipt(supabaseAdmin(), accountId, invoice)
    }
    const path = await ensureReceiptPdf(supabaseAdmin(), accountId, invoice)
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
    const invoice = await load(accountId, id)
    if (!invoice) return notFound()
    const db = supabaseAdmin()
    if (body.preview === true) return NextResponse.json({ preview: await previewReceipt(db, accountId, invoice) })
    return NextResponse.json(await sendReceipt(db, accountId, invoice, userId))
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
