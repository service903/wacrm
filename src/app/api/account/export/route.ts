// ============================================================
// GET /api/account/export - "Export all data": a ZIP of CSV files with
// the account's contacts, chats, messages, deals, invoices, quotations,
// payments, forms and more. Admin+.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { accountExportFiles } from '@/lib/export/account-data'
import { createZip, streamBytes } from '@/lib/export/zip'
import { indiaDate } from '@/lib/invoices/gst'

export const maxDuration = 300

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data: account } = await supabase.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const name = (account?.name as string | undefined) ?? 'CRM account'
    const zip = createZip(await accountExportFiles(supabase, accountId, name))
    return new NextResponse(streamBytes(new Uint8Array(zip)), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="crm-data-${indiaDate()}.zip"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
