// /api/school/exams - exams and their results (migration 103).
// GET lists exams with counts. POST { name, exam_date, default_max, csv }
// makes an exam from a marks sheet (admin+).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseMarksCsv } from '@/lib/school/marks'
import { saveResults } from '@/lib/school/results'
import { isValidDate } from '@/lib/school/students'

const HINT = 'Could not load exams. Has migration 103 been run in Supabase?'

export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const { data, error } = await db.from('exams').select('*').eq('account_id', accountId).order('created_at', { ascending: false }).limit(200)
    if (error) return NextResponse.json({ error: HINT }, { status: 500 })
    const exams = (data ?? []) as { id: string }[]
    const counts: Record<string, { students: number; viewed: number }> = {}
    if (exams.length) {
      const { data: rows } = await db.from('exam_results').select('exam_id, viewed_at').in('exam_id', exams.map((e) => e.id)).limit(50000)
      for (const r of (rows ?? []) as { exam_id: string; viewed_at: string | null }[]) {
        const c = (counts[r.exam_id] ??= { students: 0, viewed: 0 })
        c.students++
        if (r.viewed_at) c.viewed++
      }
    }
    return NextResponse.json({ exams, counts })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    if (!name) return NextResponse.json({ error: 'Enter the exam name.' }, { status: 400 })
    const date = typeof b.exam_date === 'string' && b.exam_date ? b.exam_date : null
    if (date && !isValidDate(date)) return NextResponse.json({ error: 'The exam date is not valid.' }, { status: 400 })
    const defaultMax = Math.min(1000, Math.max(1, Math.round(Number(b.default_max) || 100)))
    if (typeof b.csv !== 'string' || !b.csv.trim()) return NextResponse.json({ error: 'Choose the marks file.' }, { status: 400 })
    if (b.csv.length > 2_000_000) return NextResponse.json({ error: 'The file is too big. Split it by class.' }, { status: 400 })
    const sheet = parseMarksCsv(b.csv, defaultMax)
    if (sheet.error) return NextResponse.json({ error: sheet.error }, { status: 400 })

    const db = supabaseAdmin()
    const { data: exam, error } = await db
      .from('exams')
      .insert({ account_id: accountId, name, exam_date: date, subjects: sheet.subjects })
      .select('id, account_id')
      .single()
    if (error || !exam) return NextResponse.json({ error: HINT }, { status: 500 })
    const res = await saveResults(db, exam as { id: string; account_id: string }, sheet.rows)
    if (res.error) {
      await db.from('exams').delete().eq('id', (exam as { id: string }).id)
      return NextResponse.json({ error: res.error, unmatched: res.unmatched }, { status: 400 })
    }
    return NextResponse.json({ id: (exam as { id: string }).id, matched: res.matched.length, unmatched: res.unmatched })
  } catch (err) {
    return toErrorResponse(err)
  }
}
