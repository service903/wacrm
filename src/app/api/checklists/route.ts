// ============================================================
// /api/checklists - reusable document checklists (migration 087)
//   GET   any member: the lists and the reminder settings
//   POST  admin+: { name, items: [{ label, required }] }
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { normalizeChecklistSettings, parseChecklist, uploadPageUrl } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [lists, settings] = await Promise.all([
      supabase.from('document_checklists').select('id, name, items, updated_at').eq('account_id', accountId).order('name'),
      supabase.from('checklist_settings').select('*').eq('account_id', accountId).maybeSingle(),
    ])
    if (lists.error) {
      return NextResponse.json(
        { error: 'Could not load document checklists. Has migration 087 been run in Supabase?' },
        { status: 500 },
      )
    }
    return NextResponse.json({
      checklists: lists.data ?? [],
      settings: normalizeChecklistSettings((settings.data as Record<string, unknown> | null) ?? null),
      // For the suggested template's button.
      docsBase: uploadPageUrl('TOKEN')?.replace(/TOKEN$/, '') ?? null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = parseChecklist((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { count } = await supabaseAdmin()
      .from('document_checklists')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if ((count ?? 0) >= 100) return NextResponse.json({ error: 'You can have up to 100 checklists.' }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('document_checklists')
      .insert({ account_id: accountId, name: parsed.name, items: parsed.items })
      .select('id, name, items, updated_at')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save the checklist.' }, { status: 500 })
    return NextResponse.json({ checklist: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
