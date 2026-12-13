// GET /api/news/library - the latest updates Legalright has published
// for every business to send to its own clients (migration 098).

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

export async function GET() {
  try {
    const { supabase } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('news_library')
      .select('id, title, body, topic, published_at')
      .eq('published', true)
      .order('published_at', { ascending: false })
      .limit(20)
    if (error) return NextResponse.json({ items: [] })
    return NextResponse.json({ items: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
