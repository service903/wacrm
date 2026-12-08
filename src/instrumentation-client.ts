import * as Sentry from '@sentry/nextjs';

// Error reporting (Sentry), browser side. Off unless NEXT_PUBLIC_SENTRY_DSN
// is set. No tracing, no session replay, no personal data.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
    tracesSampleRate: 0,
    // Keep personal data out: no user details, cookies, headers, bodies
    // or URL query strings (they can hold phone numbers and tokens).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  });
}
