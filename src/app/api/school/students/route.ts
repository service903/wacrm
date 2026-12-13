// /api/school/students - students (migration 102).
// GET lists them with each parent's name and phone; filters: class,
// section, route, status (default active), q (name, roll or admission no),
// contact (a parent contact id). POST adds one (agent+).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { compareStudents, parseStudentInput, resolveParent, STUDENT_COLUMNS, STUDENT_STATUSES, type Student, type StudentStatus } from '@/lib/school/students'

const MIGRATION_HINT = 'Could not load students. Has migration 102 been run in Supabase?'

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const url = new URL(request.url)
    const db = supabaseAdmin()
    let q = db.from('students').select(STUDENT_COLUMNS).eq('account_id', accountId)
    const contact = url.searchParams.get('contact')
    if (contact) {
      if (!/^[0-9a-f-]{36}$/i.test(contact)) return NextResponse.json({ error: 'Bad contact' }, { status: 400 })
      q = q.or(`contact_id.eq.${contact},second_contact_id.eq.${contact}`)
    } else {
      const status = url.searchParams.get('status') || 'active'
      if (status !== 'all') {
        if (!STUDENT_STATUSES.includes(status as StudentStatus)) return NextResponse.json({ error: 'Bad status' }, { status: 400 })
        q = q.eq('status', status)
      }
      const cls = url.searchParams.get('class')
      if (cls) q = q.eq('class_name', cls)
      const section = url.searchParams.get('section')
      if (section) q = q.eq('section', section)
      const route = url.searchParams.get('route')
      if (route) q = q.eq('bus_route', route)
    }
    const { data, error } = await q.limit(5000)
    if (error) return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })
    let students = (data ?? []) as Student[]
    const term = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    if (term) {
      students = students.filter((s) =>
        s.name.toLowerCase().includes(term) || s.roll_no.toLowerCase() === term || (s.admission_no ?? '').toLowerCase().includes(term))
    }
    students.sort(compareStudents)

    // Parents, for names and phones.
    const ids = Array.from(new Set(students.flatMap((s) => [s.contact_id, s.second_contact_id]).filter(Boolean))) as string[]
    const parents: Record<string, { id: string; name: string | null; phone: string | null; email: string | null }> = {}
    for (let i = 0; i < ids.length; i += 300) {
      const { data: rows } = await db.from('contacts').select('id, name, phone, email').eq('account_id', accountId).in('id', ids.slice(i, i + 300))
      for (const r of (rows ?? []) as { id: string; name: string | null; phone: string | null; email: string | null }[]) parents[r.id] = r
    }

    // Every class, section and route in use, for the filters.
    const { data: all } = await db.from('students').select('class_name, section, bus_route').eq('account_id', accountId).eq('status', 'active').limit(10000)
    const rows = (all ?? []) as { class_name: string; section: string; bus_route: string }[]
    const classes: Record<string, string[]> = {}
    const routes = new Set<string>()
    for (const r of rows) {
      const list = (classes[r.class_name] ??= [])
      if (r.section && !list.includes(r.section)) list.push(r.section)
      if (r.bus_route) routes.add(r.bus_route)
    }
    for (const k of Object.keys(classes)) classes[k].sort()

    return NextResponse.json({ students, parents, classes, routes: Array.from(routes).sort() })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const input = parseStudentInput(body)
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const db = supabaseAdmin()
    // A parent typed in by phone is found or added as a contact.
    const parent = await resolveParent(db, accountId, userId, input.contact_id, body.parent_phone, body.parent_name)
    if (parent && typeof parent === 'object') return NextResponse.json({ error: parent.error }, { status: 400 })
    input.contact_id = parent
    const second = await resolveParent(db, accountId, userId, input.second_contact_id, body.second_phone, '')
    if (second && typeof second === 'object') return NextResponse.json({ error: second.error }, { status: 400 })
    input.second_contact_id = second && second !== parent ? second : null
    const { data, error } = await db.from('students').insert({ ...input, account_id: accountId }).select(STUDENT_COLUMNS).single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'This admission number is already used.' }, { status: 409 })
      return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })
    }
    return NextResponse.json({ student: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
