// ============================================================
// /api/invoices (migration 070)
//   GET  ?status=&q=&from=&to=&format=csv   list (any member)
//   POST                                     make one by hand (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { indiaDate } from '@/lib/invoices/gst'
import { INVOICE_COLUMNS, InvoiceError, issueInvoice, loadInvoiceSettings, sendInvoice } from '@/lib/invoices/issue'
import { syncLater } from '@/lib/integrations/document-sync'
import { invoicesCsv, parseManualInvoice, type CsvInvoice } from '@/lib/invoices/manual'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60)
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? ''
    const csv = url.searchParams.get('format') === 'csv'

    let query = supabase
      .from('invoices')
      .select(INVOICE_COLUMNS)
      .eq('account_id', accountId)
      .order('invoice_date', { ascending: false })
      .order('seq', { ascending: false })
      .limit(csv ? 5000 : 300)
    if (status === 'paid' || status === 'unpaid' || status === 'cancelled') query = query.eq('status', status)
    if (DATE_RE.test(from)) query = query.gte('invoice_date', from)
    if (DATE_RE.test(to)) query = query.lte('invoice_date', to)
    if (q) {
      // Commas and brackets would break the filter syntax.
      const safe = q.replace(/[,()*%\\]/g, ' ')
      query = query.or(`number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%`)
    }
    const { data, error } = await query
    if (error) {
      return NextResponse.json(
        { error: 'Could not load invoices. Has migration 070 been run in Supabase?' },
        { status: 500 },
      )
    }

    if (csv) {
      const name = `invoices-${indiaDate()}.csv`
      return new NextResponse(invoicesCsv((data ?? []) as unknown as CsvInvoice[]), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}"`,
        },
      })
    }
    return NextResponse.json({ invoices: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseManualInvoice(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const input = parsed.invoice

    const db = supabaseAdmin()
    const settings = await loadInvoiceSettings(db, accountId)
    if (!settings) {
      return NextResponse.json(
        { error: 'Fill in your business details in Settings, Invoices first.' },
        { status: 400 },
      )
    }

    let contactId: string | null = null
    if (input.conversationId) {
      const { data: conv } = await db
        .from('conversations')
        .select('id, contact_id')
        .eq('id', input.conversationId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!conv) return NextResponse.json({ error: 'Chat not found.' }, { status: 404 })
      contactId = (conv.contact_id as string | null) ?? null
    }

    let invoice = await issueInvoice(db, accountId, settings, {
      conversationId: input.conversationId,
      contactId,
      customer: input.customer,
      placeOfSupply: input.placeOfSupply,
      lines: input.lines,
      paid: input.paid ? { method: input.method ?? 'manual', transactionId: null, paidAt: new Date().toISOString() } : null,
      notes: input.notes,
      createdBy: userId,
    })
    if (input.send && invoice.conversation_id) invoice = await sendInvoice(db, accountId, invoice, userId)
    syncLater(db, accountId, { invoiceId: invoice.id })
    return NextResponse.json({ invoice })
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
