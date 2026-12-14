// /api/projects/settings - construction projects on or off, and the
// update template (migration 107). GET for any member, PUT for admin+.

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin()
      .from('project_settings')
      .select('enabled, template_name, template_language')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) return NextResponse.json({ error: 'Has migration 107 been run in Supabase?' }, { status: 500 })
    const r = (data ?? {}) as { enabled?: boolean; template_name?: string | null; template_language?: string | null }
    return NextResponse.json({ enabled: Boolean(r.enabled), template: r.template_name ? `${r.template_name}|${r.template_language ?? ''}` : '' })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown; template?: unknown }
    const row: Record<string, unknown> = { account_id: accountId, updated_at: new Date().toISOString() }
    if (typeof body.enabled === 'boolean') row.enabled = body.enabled
    if (typeof body.template === 'string') {
      const [name, lang] = body.template.split('|')
      row.template_name = /^[a-z0-9_]{1,512}$/.test(name ?? '') ? name : null
      row.template_language = row.template_name ? (lang || null) : null
    }
    const { data, error } = await supabaseAdmin()
      .from('project_settings')
      .upsert(row, { onConflict: 'account_id' })
      .select('enabled, template_name, template_language')
      .single()
    if (error || !data) return NextResponse.json({ error: 'Could not save. Has migration 107 been run in Supabase?' }, { status: 500 })
    const r = data as { enabled: boolean; template_name: string | null; template_language: string | null }
    return NextResponse.json({ enabled: r.enabled, template: r.template_name ? `${r.template_name}|${r.template_language ?? ''}` : '' })
  } catch (err) {
    return toErrorResponse(err)
  }
}
