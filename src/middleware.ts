import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { safeNextPath } from '@/lib/storage/private-files'
import { featureForPath, FEATURE_OFF_MESSAGE } from '@/lib/features/features'
import { isPlatformAdminEmail } from '@/lib/auth/platform-emails'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges - the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (user && (
    request.nextUrl.pathname === '/login' ||
    request.nextUrl.pathname === '/signup' ||
    request.nextUrl.pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      const next = request.nextUrl.pathname === '/login'
        ? safeNextPath(request.nextUrl.searchParams.get('next'))
        : null
      url.pathname = next ?? '/apps'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  // Every top-level route under src/app/(dashboard)/ belongs here -
  // middleware.test.ts reads that directory and fails on a missing one.
  const protectedPaths = ['/apps', '/dashboard', '/inbox', '/contacts', '/reviews', '/pipelines', '/broadcasts', '/campaigns', '/automations', '/flows', '/forms', '/catalog', '/invoices', '/quotations', '/expenses', '/ads', '/agents', '/notifications', '/settings', '/platform', '/email', '/email-marketing', '/tasks', '/calendar', '/compliance', '/tokens', '/school', '/projects', '/documents', '/news', '/upgrade']
  if (!user && protectedPaths.some(path => request.nextUrl.pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks)
  if (!user && request.nextUrl.pathname.startsWith('/api/whatsapp/') &&
      !request.nextUrl.pathname.includes('/webhook')) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  // Feature switches (migration 094): a feature that is off for this
  // customer's plan is hidden and refused, page and API alike. The
  // platform operator is never limited. Before the migration the call
  // fails and nothing is blocked.
  const feature = user ? featureForPath(request.nextUrl.pathname) : null
  if (
    user &&
    feature &&
    !isPlatformAdminEmail(user.email, Boolean(user.email_confirmed_at || user.confirmed_at))
  ) {
    const { data: off, error } = await supabase.rpc('my_disabled_features')
    if (!error && Array.isArray(off) && off.includes(feature)) {
      if (request.nextUrl.pathname.startsWith('/api/')) {
        return withRefreshedCookies(
          NextResponse.json({ error: FEATURE_OFF_MESSAGE, feature }, { status: 403 })
        )
      }
      const url = request.nextUrl.clone()
      url.pathname = '/upgrade'
      url.search = `?feature=${feature}`
      return withRefreshedCookies(NextResponse.redirect(url))
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
