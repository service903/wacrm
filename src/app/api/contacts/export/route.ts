// ============================================================
// GET /api/contacts/export - every contact as a CSV, with tags and
// custom fields, in the layout Contacts > Import reads. Admin+, since
// it is the whole customer list.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { contactsCsv } from '@/lib/export/account-data'
import { indiaDate } from '@/lib/invoices/gst'
import { streamBytes } from '@/lib/export/zip'

export const maxDuration = 60

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { csv } = await contactsCsv(supabase, accountId)
    return new NextResponse(streamBytes(new TextEncoder().encode(csv)), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="contacts-${indiaDate()}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
