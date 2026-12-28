// /api/web-forms/[token]/banner   PUBLIC: the picture at the top of the form.

import { NextResponse } from 'next/server'

import { loadBanner } from '@/lib/forms/banner'
import { loadWebForm } from '@/lib/forms/web-server'
import { imageType, loadLogo } from '@/lib/invoices/issue'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const page = await loadWebForm((await params).token)
  const bytes = page ? ((await loadBanner(page.db, page.form.account_id)) ?? (await loadLogo(page.db, page.form.account_id))) : null
  if (!bytes) return new NextResponse(null, { status: 404 })
  return new NextResponse(Buffer.from(bytes), {
    headers: { 'Content-Type': imageType(bytes) ?? 'image/jpeg', 'Cache-Control': 'public, max-age=300' },
  })
}
