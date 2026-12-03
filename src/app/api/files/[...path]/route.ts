import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseServiceRole } from '@/lib/supabase/admin'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  PRIVATE_FILES_BUCKET,
  SIGNED_URL_SECONDS,
  objectPathFromSegments,
  pathBelongsToAccount,
} from '@/lib/storage/private-files'

/**
 * Opens a private customer file (migration 068).
 *
 * Signed in to the business that owns the file: redirect to a signed
 * storage link that expires in a few minutes. Not signed in: a browser
 * is sent to the login page and comes back here afterwards. Anyone
 * else gets a plain "not found", so the route never confirms that a
 * file exists in another business.
 */

const NO_STORE = { 'Cache-Control': 'private, no-store' }

function notFound() {
  return NextResponse.json({ error: 'File not found' }, { status: 404, headers: NO_STORE })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params
  const objectPath = objectPathFromSegments(segments)
  if (!objectPath) return notFound()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    const wantsPage = (request.headers.get('accept') ?? '').includes('text/html')
    if (wantsPage) {
      const url = new URL(request.url)
      const login = new URL('/login', url.origin)
      login.searchParams.set('next', url.pathname)
      return NextResponse.redirect(login, { headers: NO_STORE })
    }
    return NextResponse.json({ error: 'Please sign in' }, { status: 401, headers: NO_STORE })
  }

  const limit = checkRateLimit(`private-file:${user.id}`, RATE_LIMITS.whatsappMedia)
  if (!limit.success) return rateLimitResponse(limit)

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', user.id)
    .maybeSingle()
  const accountId = profile?.account_id as string | undefined
  if (!accountId || !pathBelongsToAccount(objectPath, accountId)) return notFound()

  const download = new URL(request.url).searchParams.has('download')
  const { data, error } = await supabaseServiceRole()
    .storage.from(PRIVATE_FILES_BUCKET)
    .createSignedUrl(objectPath, SIGNED_URL_SECONDS, download ? { download: true } : undefined)
  if (error || !data?.signedUrl) return notFound()

  return NextResponse.redirect(data.signedUrl, { status: 302, headers: NO_STORE })
}
