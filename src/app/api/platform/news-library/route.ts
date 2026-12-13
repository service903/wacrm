import { NextResponse } from 'next/server'

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import { parseLibraryInput } from '@/lib/news/template'
import { supabaseServiceRole } from '@/lib/supabase/admin'

/**
 * /api/platform/news-library - the updates Legalright publishes for
 * every business to send to its clients (migration 098). Operator only.
 *   GET   all of them, newest first
 *   POST  { title, body, topic?, published }
 */

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function GET() {
  try {
    await requirePlatformAdmin()
    const { data, error } = await supabaseServiceRole()
      .from('news_library')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) return NextResponse.json({ error: 'Could not load the library. Has migration 098 been run?' }, { status: 500 })
    return NextResponse.json({ items: data ?? [] })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    return NextResponse.json({ error: 'Could not load the library.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    await requirePlatformAdmin()
    const parsed = parseLibraryInput((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseServiceRole()
      .from('news_library')
      .insert({ ...parsed.value, published_at: parsed.value.published ? new Date().toISOString() : null })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
    return NextResponse.json({ item: data })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
  }
}
