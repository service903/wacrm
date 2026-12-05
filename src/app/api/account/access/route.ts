// ============================================================
// GET /api/account/access - is the caller's account paused or past its
// end date (migration 064)? Powers the dashboard's "paused" screen and
// the "access ends in N days" banner. Resolves even for a blocked
// account (that's the point), and only reveals the caller's own state.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { daysLeft, graceOf } from "@/lib/auth/account-access";

export async function GET() {
  try {
    const { access } = await getCurrentAccount({ allowBlocked: true });
    return NextResponse.json({
      state: access.isPlatformAdmin ? "active" : access.state,
      accessUntil: access.accessUntil,
      daysLeft: daysLeft(access.accessUntil),
      grace: access.isPlatformAdmin ? null : graceOf(access.accessUntil),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
