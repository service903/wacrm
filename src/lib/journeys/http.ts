// Shared error handling for the campaign routes (migration 122).

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'

import { JourneyError } from './journeys'

export async function journeyRoute(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof JourneyError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}
