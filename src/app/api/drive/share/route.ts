// /api/drive/share - sharing links (migration 118).
// POST { file_id | folder_id | project_file_id, days }: a new link (agent+).
// DELETE ?id=<share>: switch it off (agent+). The record stays.

import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { SHARE_DAYS } from '@/lib/drive/drive'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { uuidOrNull } from '@/lib/tasks/tasks'

const TARGETS = { file_id: 'drive_files', folder_id: 'drive_folders', project_file_id: 'project_files' } as const

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const keys = (Object.keys(TARGETS) as (keyof typeof TARGETS)[]).filter((k) => uuidOrNull(b[k]))
    const days = Number(b.days)
    if (keys.length !== 1 || !(SHARE_DAYS as readonly number[]).includes(days)) {
      return NextResponse.json({ error: 'Choose one thing to share and how long for.' }, { status: 400 })
    }
    const key = keys[0]
    const db = supabaseAdmin()
    const { data: target } = await db.from(TARGETS[key]).select('id').eq('id', b[key] as string).eq('account_id', accountId).maybeSingle()
    if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const token = randomBytes(16).toString('base64url')
    const expires_at = new Date(Date.now() + days * 24 * 60 * 60_000).toISOString()
    const { error } = await db.from('drive_shares').insert({ account_id: accountId, token, [key]: b[key], expires_at, created_by: userId })
    if (error) return NextResponse.json({ error: 'Could not make the link.' }, { status: 500 })
    return NextResponse.json({ token, expires_at })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull(new URL(request.url).searchParams.get('id'))
    if (!id) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data } = await supabaseAdmin()
      .from('drive_shares')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    return data ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
