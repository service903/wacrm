// ============================================================
// /api/invoices (migration 070)
//   GET  ?status=&q=&from=&to=&format=csv   list (any member)
//        status may also be "overdue"; the list carries an "outstanding"
//        summary of every unpaid invoice (migration 085)
//   POST                                     make one by hand (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { indiaDate } from '@/lib/invoices/gst'
import { INVOICE_COLUMNS, InvoiceError, issueInvoice, loadInvoiceSettings, sendInvoice } from '@/lib/invoices/issue'
import { syncLater } from '@/lib/integrations/document-sync'
import { invoicesCsv, parseManualInvoice, type CsvInvoice } from '@/lib/invoices/manual'
import { ageing, REMINDER_COLUMNS } from '@/lib/invoices/reminders'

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
    // From a chat's "Send invoice": that customer's invoices only.
    const conversation = url.searchParams.get('conversation') ?? ''
    let chatFilter: string | null = null
    if (/^[0-9a-f-]{36}$/i.test(conversation) && !q) {
      const { data: conv } = await supabase
        .from('conversations')
        .select('id, contact_id')
        .eq('id', conversation)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!conv) return NextResponse.json({ invoices: [], outstanding: null })
      const c = conv as { id: string; contact_id: string | null }
      const parts = [`conversation_id.eq.${c.id}`]
      if (c.contact_id) {
        parts.push(`contact_id.eq.${c.contact_id}`)
        // Invoices typed in by number are not linked to the chat yet:
        // match the last 10 digits of the contact's numbers, whatever
        // spaces or + they were typed with.
        const { data: contact } = await supabase.from('contacts').select('*').eq('id', c.contact_id).maybeSingle()
        const row = (contact ?? {}) as { phone?: string | null; whatsapp_phone?: string | null }
        for (const p of [row.phone, row.whatsapp_phone]) {
          const d = (p ?? '').replace(/\D/g, '').slice(-10)
          if (d.length === 10) parts.push(`customer_phone.ilike.*${d.split('').join('*')}`)
        }
      }
      chatFilter = parts.join(',')
    }

    const today = indiaDate()
    const build = (columns: string, withDue: boolean) => {
      let query = supabase
        .from('invoices')
        .select(columns)
        .eq('account_id', accountId)
        .order('invoice_date', { ascending: false })
        .order('seq', { ascending: false })
        .limit(csv ? 5000 : 300)
      if (status === 'paid' || status === 'unpaid' || status === 'cancelled') query = query.eq('status', status)
      // Cancelled invoices only show under their own filter (the CSV keeps them).
      else if (!csv && status !== 'overdue') query = query.neq('status', 'cancelled')
      if (status === 'overdue') {
        query = query.eq('status', 'unpaid')
        if (withDue) query = query.lt('due_date', today)
      }
      if (chatFilter) query = query.or(chatFilter)
      if (DATE_RE.test(from)) query = query.gte('invoice_date', from)
      if (DATE_RE.test(to)) query = query.lte('invoice_date', to)
      if (q) {
        // Commas and brackets would break the filter syntax.
        const safe = q.replace(/[,()*%\\]/g, ' ')
        query = query.or(`number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%`)
      }
      return query
    }
    // The reminder columns exist once migration 085 is run.
    let { data, error } = await build(csv ? INVOICE_COLUMNS : `${INVOICE_COLUMNS}, ${REMINDER_COLUMNS}`, !csv)
    if (error && !csv) ({ data, error } = await build(INVOICE_COLUMNS, false))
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
    // Who owes money: every unpaid invoice, whatever the filters.
    let outstanding = null
    const { data: unpaid, error: unpaidError } = await supabase
      .from('invoices')
      .select('status, total, due_date, customer_name, customer_phone, paid_claim')
      .eq('account_id', accountId)
      .eq('status', 'unpaid')
      .limit(5000)
    if (!unpaidError) outstanding = ageing(unpaid ?? [], today)
    return NextResponse.json({ invoices: data ?? [], outstanding })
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
      exportType: input.exportType,
      lines: input.lines,
      paid: input.paid ? { method: input.method ?? 'manual', transactionId: null, paidAt: new Date().toISOString() } : null,
      notes: input.notes,
      createdBy: userId,
    })
    if (input.send) invoice = await sendInvoice(db, accountId, invoice, userId, { whatsapp: Boolean(invoice.conversation_id) })
    syncLater(db, accountId, { invoiceId: invoice.id })
    return NextResponse.json({ invoice })
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
