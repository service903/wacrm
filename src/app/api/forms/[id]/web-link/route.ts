// /api/forms/[id]/web-link   (admin+)
//   POST    turns the web link on (or returns the one it has)
//   DELETE  turns it off; the old link stops working

import { randomBytes } from 'node:crypto'

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { validateDefinition } from '@/lib/forms/definition'

type Ctx = { params: Promise<{ id: string }> }
const MISSING = 'Could not do that. Has migration 133 been run in Supabase?'

export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const db = supabaseAdmin()
    const { data, error } = await db.from('crm_forms').select('web_token, definition').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (error) return NextResponse.json({ error: MISSING }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Form not found.' }, { status: 404 })
    const problems = validateDefinition(data.definition)
    if (!problems.ok) return NextResponse.json({ error: problems.errors[0] }, { status: 400 })
    if (data.web_token) return NextResponse.json({ token: data.web_token })
    const token = randomBytes(18).toString('base64url')
    const saved = await db.from('crm_forms').update({ web_token: token }).eq('id', id).eq('account_id', accountId)
    if (saved.error) return NextResponse.json({ error: MISSING }, { status: 500 })
    return NextResponse.json({ token })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const { error } = await supabaseAdmin().from('crm_forms').update({ web_token: null }).eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: MISSING }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
