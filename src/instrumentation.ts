import * as Sentry from '@sentry/nextjs';

/**
 * Error reporting (Sentry), server and edge side.
 *
 * Off unless NEXT_PUBLIC_SENTRY_DSN is set, so local dev and self hosted
 * installs without Sentry behave exactly as before. No performance tracing
 * and no personal data (IP, cookies, request bodies) are sent: only the
 * error, its stack trace and the route it happened on.
 */
export async function register() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    tracesSampleRate: 0,
    // Keep personal data out: no user details, cookies, headers, bodies
    // or URL query strings (they can hold phone numbers and tokens).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  });
}

// Errors thrown in route handlers, server components and server actions.
export const onRequestError = Sentry.captureRequestError;
