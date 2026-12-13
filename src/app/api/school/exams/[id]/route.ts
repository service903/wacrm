// /api/school/exams/[id] - one exam (migration 103).
// GET: the exam with every student's result. PUT { csv, default_max }:
// replace the marks (only before sending). PATCH { name, exam_date }.
// DELETE removes the exam and its cards.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseMarksCsv } from '@/lib/school/marks'
import { saveResults, type ExamRow } from '@/lib/school/results'
import { compareStudents, isValidDate, type Student } from '@/lib/school/students'

type Ctx = { params: Promise<{ id: string }> }

async function loadExam(accountId: string, id: string): Promise<ExamRow | null> {
  const { data } = await supabaseAdmin().from('exams').select('*').eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as ExamRow | null) ?? null
}

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const exam = await loadExam(accountId, id)
    if (!exam) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: rows } = await db
      .from('exam_results')
      .select('id, student_id, marks, total, max_total, percent, grade, remarks, token, wa_status, wa_error, email_status, sent_at, viewed_at')
      .eq('exam_id', id)
      .limit(5000)
    const results = (rows ?? []) as { student_id: string }[]
    const ids = results.map((r) => r.student_id)
    const students: Record<string, Student> = {}
    const parents: Record<string, { name: string | null; phone: string | null; email: string | null }> = {}
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await db.from('students').select('*').in('id', ids.slice(i, i + 300))
      for (const s of (data ?? []) as Student[]) students[s.id] = s
    }
    const pids = Array.from(new Set(Object.values(students).map((s) => s.contact_id).filter(Boolean))) as string[]
    for (let i = 0; i < pids.length; i += 300) {
      const { data } = await db.from('contacts').select('id, name, phone, email').in('id', pids.slice(i, i + 300))
      for (const c of (data ?? []) as { id: string; name: string | null; phone: string | null; email: string | null }[]) parents[c.id] = c
    }
    results.sort((a, b) => (students[a.student_id] && students[b.student_id] ? compareStudents(students[a.student_id], students[b.student_id]) : 0))
    return NextResponse.json({ exam, results, students, parents })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const exam = await loadExam(accountId, id)
    if (!exam) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (exam.status !== 'draft') return NextResponse.json({ error: 'These results were already sent. Make a new exam for corrections.' }, { status: 409 })
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (typeof b.csv !== 'string' || !b.csv.trim() || b.csv.length > 2_000_000) return NextResponse.json({ error: 'Choose the marks file.' }, { status: 400 })
    const sheet = parseMarksCsv(b.csv, Math.min(1000, Math.max(1, Math.round(Number(b.default_max) || 100))))
    if (sheet.error) return NextResponse.json({ error: sheet.error }, { status: 400 })
    const db = supabaseAdmin()
    const res = await saveResults(db, exam, sheet.rows)
    if (res.error) return NextResponse.json({ error: res.error, unmatched: res.unmatched }, { status: 400 })
    await db.from('exams').update({ subjects: sheet.subjects, updated_at: new Date().toISOString() }).eq('id', id)
    return NextResponse.json({ matched: res.matched.length, unmatched: res.unmatched })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    if (!name) return NextResponse.json({ error: 'Enter the exam name.' }, { status: 400 })
    const date = typeof b.exam_date === 'string' && b.exam_date ? b.exam_date : null
    if (date && !isValidDate(date)) return NextResponse.json({ error: 'The exam date is not valid.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('exams')
      .update({ name, exam_date: date, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const { error } = await supabaseAdmin().from('exams').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
