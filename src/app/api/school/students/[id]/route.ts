// /api/school/students/[id] - edit or delete one student (agent+, migration 102).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseStudentInput, resolveParent, STUDENT_COLUMNS } from '@/lib/school/students'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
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
    const { data, error } = await db
      .from('students')
      .update({ ...input, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select(STUDENT_COLUMNS)
      .maybeSingle()
    if (error?.code === '23505') return NextResponse.json({ error: 'This admission number is already used.' }, { status: 409 })
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ student: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const { error } = await supabaseAdmin().from('students').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
