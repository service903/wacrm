// /api/school/absence - absence alerts (migration 104).
// GET ?date=YYYY-MM-DD: the alerts for that day. POST { date, template,
// student_ids?, csv? }: mark students absent; the 5 minute job tells
// their parents. DELETE ?id=: take back an alert not sent yet. Agent+.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseAbsentCsv, todayInIndia } from '@/lib/school/absence-template'
import { loadStudents, matchRows } from '@/lib/school/results'
import { isValidDate } from '@/lib/school/students'

const HINT = 'Could not load. Has migration 104 been run in Supabase?'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Today, or up to 3 days back. */
function okDate(v: unknown): string | null {
  if (typeof v !== 'string' || !isValidDate(v)) return null
  const today = todayInIndia()
  const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10)
  return v <= today && v >= earliest ? v : null
}

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const date = new URL(request.url).searchParams.get('date') || todayInIndia()
    if (!isValidDate(date)) return NextResponse.json({ error: 'Bad date' }, { status: 400 })
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('absence_alerts')
      .select('id, student_id, status, error, sent_at, created_at')
      .eq('account_id', accountId)
      .eq('absent_on', date)
      .limit(3000)
    if (error) return NextResponse.json({ error: HINT }, { status: 500 })
    return NextResponse.json({ date, today: todayInIndia(), alerts: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const date = okDate(b.date)
    if (!date) return NextResponse.json({ error: 'Alerts can be sent for today or the last 3 days only.' }, { status: 400 })
    const [name, language] = typeof b.template === 'string' ? b.template.split('|') : []
    if (!name) return NextResponse.json({ error: 'Choose an approved WhatsApp template.' }, { status: 400 })
    const db = supabaseAdmin()
    let tq = db.from('message_templates').select('id').eq('account_id', accountId).eq('name', name).eq('status', 'APPROVED')
    if (language) tq = tq.eq('language', language)
    const { data: tpl } = await tq.limit(1).maybeSingle()
    if (!tpl) return NextResponse.json({ error: 'That template is not approved yet.' }, { status: 400 })

    let ids: string[] = []
    let unmatched: { row: number; reason: string }[] = []
    if (typeof b.csv === 'string' && b.csv.trim()) {
      if (b.csv.length > 1_000_000) return NextResponse.json({ error: 'The file is too big.' }, { status: 400 })
      const parsed = parseAbsentCsv(b.csv)
      if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 })
      const match = matchRows(await loadStudents(db, accountId), parsed.rows, false)
      ids = match.matched.map((m) => m.student_id)
      unmatched = match.unmatched
    } else if (Array.isArray(b.student_ids)) {
      ids = Array.from(new Set(b.student_ids.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))).slice(0, 3000)
      if (ids.length) {
        // Only this school's students.
        const found: string[] = []
        for (let i = 0; i < ids.length; i += 300) {
          const { data } = await db.from('students').select('id').eq('account_id', accountId).in('id', ids.slice(i, i + 300))
          found.push(...((data ?? []) as { id: string }[]).map((r) => r.id))
        }
        ids = found
      }
    }
    if (ids.length === 0) return NextResponse.json({ error: 'No students were chosen.', unmatched }, { status: 400 })

    const rows = ids.map((student_id) => ({ account_id: accountId, student_id, absent_on: date, template_name: name, template_language: language || null, created_by: userId }))
    let added = 0
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error } = await db
        .from('absence_alerts')
        .upsert(rows.slice(i, i + 500), { onConflict: 'student_id,absent_on', ignoreDuplicates: true })
        .select('id')
      if (error) return NextResponse.json({ error: HINT }, { status: 500 })
      added += (data ?? []).length
    }
    return NextResponse.json({ added, already: ids.length - added, unmatched })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const id = new URL(request.url).searchParams.get('id') ?? ''
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 })
    const { data } = await supabaseAdmin().from('absence_alerts').delete().eq('id', id).eq('account_id', accountId).is('status', null).select('id').maybeSingle()
    if (!data) return NextResponse.json({ error: 'This alert was already sent.' }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
