// /api/deals/[id]/agreement?template_id=...  An agreement template with
// its blanks filled in from this deal (migration 089), ready to check
// and edit before sending.

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { fillAgreement } from '@/lib/esign/esign'
import { formatAmount } from '@/lib/invoices/gst'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { id } = await params
    const templateId = new URL(request.url).searchParams.get('template_id') ?? ''
    const [{ data: deal }, { data: tpl }, { data: inv }, { data: acc }] = await Promise.all([
      supabase.from('deals').select('title, value, currency, contact:contacts(name, phone, email, company)').eq('id', id).eq('account_id', accountId).maybeSingle(),
      supabase.from('agreement_templates').select('name, body').eq('id', templateId).eq('account_id', accountId).maybeSingle(),
      supabase.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle(),
      supabase.from('accounts').select('name').eq('id', accountId).maybeSingle(),
    ])
    if (!deal || !tpl) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const d = deal as unknown as {
      title: string
      value: number | null
      currency: string | null
      contact: { name: string | null; phone: string | null; email: string | null; company: string | null } | null
    }
    const t = tpl as { name: string; body: string }
    const s = inv as { trade_name?: string | null; legal_name?: string | null } | null
    const fee = d.value ? `${(d.currency ?? 'INR') === 'INR' ? '₹' : `${d.currency} `}${formatAmount(Math.round(Number(d.value) * 100))}` : ''
    const body = fillAgreement(t.body, {
      customer_name: d.contact?.name ?? '',
      customer_phone: d.contact?.phone ?? '',
      customer_email: d.contact?.email ?? '',
      customer_company: d.contact?.company ?? '',
      service: d.title,
      fee,
      date: new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }),
      business_name: s?.trade_name || s?.legal_name || (acc as { name?: string } | null)?.name || '',
    })
    return NextResponse.json({ title: `${t.name}${d.contact?.name ? ` - ${d.contact.name}` : ''}`.slice(0, 150), body })
  } catch (err) {
    return toErrorResponse(err)
  }
}
