// ============================================================
// /api/agreement-templates - agreement texts with blanks (migration 089)
//   GET   any member: the templates, the e-sign settings and the
//         signing page address (for the suggested template's button)
//   POST  admin+: { name, body }
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { cleanTemplate, signPageUrl } from '@/lib/esign/esign'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [list, settings] = await Promise.all([
      supabase.from('agreement_templates').select('id, name, body, updated_at').eq('account_id', accountId).order('name'),
      supabase.from('esign_settings').select('template_name, template_language').eq('account_id', accountId).maybeSingle(),
    ])
    if (list.error) {
      return NextResponse.json({ error: 'Could not load agreements. Has migration 089 been run in Supabase?' }, { status: 500 })
    }
    const s = settings.data as { template_name: string | null; template_language: string | null } | null
    return NextResponse.json({
      templates: list.data ?? [],
      settings: { template_name: s?.template_name ?? null, template_language: s?.template_language ?? null },
      signBase: signPageUrl('TOKEN')?.replace(/TOKEN$/, '') ?? null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = cleanTemplate((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('agreement_templates')
      .insert({ account_id: accountId, ...parsed })
      .select('id, name, body, updated_at')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save the agreement.' }, { status: 500 })
    return NextResponse.json({ template: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
