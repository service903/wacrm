// /api/account/setup
//   GET   which of the "Get set up" steps this account has done.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export async function GET() {
  try {
    const { accountId } = await requireRole('viewer')
    const db = supabaseAdmin()
    const count = (table: string) => db.from(table).select('account_id', { count: 'exact', head: true }).eq('account_id', accountId)
    const [whatsapp, contacts, template, members, business, logo, quotation] = await Promise.all([
      count('whatsapp_config').eq('status', 'connected'),
      count('contacts'),
      count('message_templates').eq('status', 'APPROVED'),
      count('profiles'),
      count('invoice_settings'),
      // The logo printed on documents (see logoPath in lib/invoices/issue).
      db.storage.from(PRIVATE_FILES_BUCKET).list(`account-${accountId}/invoices`, { search: 'logo' }),
      count('quotations').or('sent_at.not.is.null,emailed_at.not.is.null'),
    ])
    const failed = [whatsapp, contacts, template, members, business, logo, quotation].find((r) => r.error)
    if (failed) return NextResponse.json({ error: 'Could not check the setup steps.' }, { status: 500 })
    return NextResponse.json(
      {
        whatsappConnected: (whatsapp.count ?? 0) > 0,
        hasBusinessDetails: (business.count ?? 0) > 0 && (logo.data ?? []).some((f) => f.name === 'logo'),
        hasContacts: (contacts.count ?? 0) > 0,
        hasApprovedTemplate: (template.count ?? 0) > 0,
        hasSentQuotation: (quotation.count ?? 0) > 0,
        memberCount: members.count ?? 1,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
