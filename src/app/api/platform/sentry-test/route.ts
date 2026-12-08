import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';

/**
 * GET /api/platform/sentry-test - throws on purpose so the operator can
 * check that error reports reach Sentry. Platform admins only; everyone
 * else gets a 404 so the route's existence isn't revealed.
 */
export async function GET() {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    if (err instanceof NotPlatformAdminError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    throw err;
  }
  throw new Error(`Sentry test error (sent on purpose by a platform admin at ${new Date().toISOString()})`);
}
