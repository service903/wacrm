import { NextResponse } from 'next/server';

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform';

/**
 * GET /api/platform/me - { isPlatformAdmin } for the signed-in user.
 * Lets the sidebar show the operator's "Customers" link. Always 200 so it
 * reveals nothing beyond "you are / aren't an operator".
 */
export async function GET() {
  try {
    await requirePlatformAdmin();
    return NextResponse.json({ isPlatformAdmin: true });
  } catch (err) {
    if (!(err instanceof NotPlatformAdminError)) {
      console.error('[platform/me] check failed:', err);
    }
    return NextResponse.json({ isPlatformAdmin: false });
  }
}
