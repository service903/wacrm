import { NextResponse } from 'next/server'

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import { parseLibraryInput } from '@/lib/news/template'
import { supabaseServiceRole } from '@/lib/supabase/admin'

/** /api/platform/news-library/[id] - edit (PATCH) or delete one library update. Operator only. */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    const parsed = parseLibraryInput((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseServiceRole()
    const { data: before } = await db.from('news_library').select('published_at').eq('id', id).maybeSingle()
    if (!before) return notFound()
    const was = (before as { published_at: string | null }).published_at
    const { data, error } = await db
      .from('news_library')
      .update({
        ...parsed.value,
        published_at: parsed.value.published ? (was ?? new Date().toISOString()) : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
    return NextResponse.json({ item: data })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    await supabaseServiceRole().from('news_library').delete().eq('id', id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    return NextResponse.json({ error: 'Could not delete the update.' }, { status: 500 })
  }
}
