// Shared error handling for the email marketing routes (migration 082).

import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'

import { CampaignError } from './campaigns'
import { EmailError } from './resend'

/** Runs a route body; known errors become their message, the rest a 500. */
export async function campaignRoute(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof CampaignError || err instanceof EmailError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}

export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => ({}))
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
}
