// /api/projects - construction projects (migration 107).
// GET: every project with its stages, owner and stage bills.
// POST: a new project with its stage payment plan (agent+).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseProject } from '@/lib/projects/plan'
import { saveProject, type ProjectRow, type StageRow } from '@/lib/projects/projects'

export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const { data, error } = await db.from('projects').select('*').eq('account_id', accountId).order('created_at', { ascending: false }).limit(500)
    if (error) return NextResponse.json({ error: 'Could not load projects. Has migration 107 been run in Supabase?' }, { status: 500 })
    const projects = (data ?? []) as ProjectRow[]
    const ids = projects.map((p) => p.id)
    const { data: st } = ids.length ? await db.from('project_stages').select('*').in('project_id', ids).order('position') : { data: [] }
    const stages = (st ?? []) as StageRow[]
    const contactIds = [...new Set(projects.map((p) => p.contact_id).filter(Boolean))] as string[]
    const { data: cs } = contactIds.length ? await db.from('contacts').select('id, name, phone').in('id', contactIds) : { data: [] }
    const invoiceIds = stages.map((s) => s.invoice_id).filter(Boolean) as string[]
    const { data: inv } = invoiceIds.length
      ? await db.from('invoices').select('id, number, status, total, due_date').in('id', invoiceIds)
      : { data: [] }
    const { data: settings } = await db.from('invoice_settings').select('account_id').eq('account_id', accountId).maybeSingle()
    return NextResponse.json({
      projects,
      stages,
      contacts: Object.fromEntries(((cs ?? []) as { id: string }[]).map((c) => [c.id, c])),
      invoices: Object.fromEntries(((inv ?? []) as { id: string }[]).map((i) => [i.id, i])),
      invoicesReady: Boolean(settings),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const input = parseProject(await request.json().catch(() => ({})))
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const res = await saveProject(supabaseAdmin(), accountId, userId, input, null)
    if ('error' in res) return NextResponse.json({ error: res.error }, { status: 400 })
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}
