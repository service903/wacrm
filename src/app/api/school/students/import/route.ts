// /api/school/students/import - add or update students from a CSV
// (admin+, migration 102). Body: { csv: string }. Parents are found by
// phone or created. At most 3000 rows per file.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { importStudents, parseStudentCsv } from '@/lib/school/students'

export const maxDuration = 60

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { csv?: unknown }
    if (typeof body.csv !== 'string' || !body.csv.trim()) return NextResponse.json({ error: 'Choose a CSV file.' }, { status: 400 })
    if (body.csv.length > 2_000_000) return NextResponse.json({ error: 'The file is too big. Split it into smaller files.' }, { status: 400 })
    const parsed = parseStudentCsv(body.csv)
    if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const result = await importStudents(supabaseAdmin(), accountId, userId, parsed.rows)
    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
