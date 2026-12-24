// ============================================================
// /api/quotations (migration 071)
//   GET  ?status=&q=&conversation=   list (any member)
//   POST               make one, and send it in the chat if asked (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { chatDocumentsFilter } from '@/lib/documents/chat-filter'
import { documentContact } from '@/lib/documents/customer-link'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { indiaDate } from '@/lib/invoices/gst'
import { InvoiceError, loadInvoiceSettings } from '@/lib/invoices/issue'
import { parseManualInvoice } from '@/lib/invoices/manual'
import { syncLater } from '@/lib/integrations/document-sync'
import { issueQuotation, QUOTE_COLUMNS, sendQuotation } from '@/lib/quotations/quotes'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60)
    // From a chat's "Send quotation": that customer's quotations only.
    const conversation = url.searchParams.get('conversation') ?? ''
    let chatFilter: string | null = null
    if (/^[0-9a-f-]{36}$/i.test(conversation) && !q) {
      chatFilter = await chatDocumentsFilter(supabase, accountId, conversation)
      if (!chatFilter) return NextResponse.json({ quotations: [], today: indiaDate() })
    }

    let query = supabase
      .from('quotations')
      .select(QUOTE_COLUMNS)
      .eq('account_id', accountId)
      .order('quote_date', { ascending: false })
      .order('seq', { ascending: false })
      .limit(300)
    const today = indiaDate()
    if (status === 'open') query = query.eq('status', 'open').gte('valid_until', today)
    else if (status === 'expired') query = query.eq('status', 'open').lt('valid_until', today)
    else if (status === 'accepted' || status === 'declined' || status === 'cancelled') query = query.eq('status', status)
    if (chatFilter) query = query.or(chatFilter)
    if (q) {
      const safe = q.replace(/[,()*%\\]/g, ' ')
      query = query.or(`number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%`)
    }
    const { data, error } = await query
    if (error) {
      return NextResponse.json(
        { error: 'Could not load quotations. Has migration 071 been run in Supabase?' },
        { status: 500 },
      )
    }
    return NextResponse.json({ quotations: data ?? [], today })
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
    const validDays = typeof body.validDays === 'number' && Number.isInteger(body.validDays) ? body.validDays : null
    if (validDays !== null && (validDays < 1 || validDays > 365)) {
      return NextResponse.json({ error: 'Valid days must be from 1 to 365.' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const settings = await loadInvoiceSettings(db, accountId)
    if (!settings) {
      return NextResponse.json(
        { error: 'Fill in your business details in Settings, Invoices first.' },
        { status: 400 },
      )
    }

    const link = await documentContact(db, accountId, input)
    if ('missing' in link) return NextResponse.json({ error: link.missing }, { status: 404 })
    const contactId = link.contactId

    let quote = await issueQuotation(db, accountId, settings, {
      conversationId: input.conversationId,
      contactId,
      customer: input.customer,
      placeOfSupply: input.placeOfSupply,
      exportType: input.exportType,
      lines: input.lines,
      notes: input.notes,
      validDays,
      createdBy: userId,
    })
    if (input.send) quote = await sendQuotation(db, accountId, quote, userId, { whatsapp: Boolean(quote.conversation_id) })
    syncLater(db, accountId, { quoteId: quote.id })
    return NextResponse.json({ quotation: quote })
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
