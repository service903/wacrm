// ============================================================
// GET /api/invoices/tally?kind=masters|vouchers&from=&to=&<ledger names>
// Tally XML for TallyPrime's Import: customer ledgers (masters) or
// Sales and Receipt vouchers for invoices in the date range. Any
// member, like the invoice CSV.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import {
  sanitizeLedgerNames,
  tallyMastersXml,
  tallyVouchersXml,
  type TallyInvoice,
} from '@/lib/invoices/tally'
import { fetchPagesUpTo } from '@/lib/supabase/paged-query'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const COLUMNS =
  'number, invoice_date, doc_type, status, customer_name, customer_phone, customer_gstin, customer_address, customer_country, place_of_supply, items, taxable, cgst, sgst, igst, total, payment_method, transaction_id, paid_at'

export const maxDuration = 60

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const kind = url.searchParams.get('kind') === 'masters' ? 'masters' : 'vouchers'
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? ''
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
      return NextResponse.json({ error: 'Choose a start and end date.' }, { status: 400 })
    }
    const ledgers = sanitizeLedgerNames(Object.fromEntries(url.searchParams))

    // Invoices billed in the range, plus earlier ones paid in it (their
    // receipts belong to this period).
    const fromStart = new Date(`${from}T00:00:00+05:30`).toISOString()
    const rows = await fetchPagesUpTo<TallyInvoice>(
      (start, end) =>
        supabase
          .from('invoices')
          .select(COLUMNS)
          .eq('account_id', accountId)
          .neq('status', 'cancelled')
          .lte('invoice_date', to)
          .or(`invoice_date.gte.${from},paid_at.gte.${fromStart}`)
          .order('invoice_date')
          .order('seq')
          .range(start, end) as unknown as PromiseLike<{ data: TallyInvoice[] | null; error: { message: string } | null }>,
      20_000,
    )

    const name = `tally-${kind}-${from}-to-${to}.xml`
    let xml: string
    if (kind === 'masters') {
      xml = tallyMastersXml(rows, ledgers, { includeAccountLedgers: url.searchParams.get('accounts') !== '0' })
    } else {
      xml = tallyVouchersXml(rows, ledgers, { from, to }).xml
    }
    return new NextResponse(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
