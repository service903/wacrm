import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { exchangeEmbeddedSignupCode, MetaApiError } from '@/lib/whatsapp/meta-api'
import { embeddedSignupConfig } from '@/lib/whatsapp/meta-apps'
import { saveWhatsAppConnection } from '@/lib/whatsapp/save-connection'
import { isNumericMetaId } from '@/lib/whatsapp/waba-pairing'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/** Graph version the browser SDK is initialised with. */
const EMBEDDED_SIGNUP_GRAPH_VERSION = 'v21.0'

/**
 * GET /api/whatsapp/embedded-signup
 *
 * Tells the settings page whether the "Connect WhatsApp" button can be
 * shown, and with which public ids. The app id and configuration id are
 * not secrets — Meta's own snippet puts both in the page.
 */
export async function GET() {
  try {
    await requireRole('admin')
    const cfg = embeddedSignupConfig()
    if (!cfg) return NextResponse.json({ enabled: false })
    return NextResponse.json({
      enabled: true,
      appId: cfg.appId,
      configId: cfg.configId,
      graphVersion: EMBEDDED_SIGNUP_GRAPH_VERSION,
    })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in embedded-signup GET:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}

/**
 * POST /api/whatsapp/embedded-signup
 *
 * Body: { code, phone_number_id, waba_id, pin }
 *
 * `code` comes from FB.login's callback, the two ids from the
 * WA_EMBEDDED_SIGNUP "FINISH" message, `pin` is the 6-digit two-step
 * verification PIN the admin chose (registration sets it on a new
 * number, and must match it on a number that already has one).
 * The code is swapped server-side for the customer's business token,
 * then the number goes through exactly the same verify / register /
 * subscribe / encrypt-and-store path as the manual form.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const cfg = embeddedSignupConfig()
    if (!cfg) {
      return NextResponse.json({ error: t('embeddedSignup.notConfigured') }, { status: 503 })
    }

    let body: Record<string, unknown>
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: t('embeddedSignup.codeRequired') }, { status: 400 })
    }
    const { code, phone_number_id, waba_id, pin } = body

    if (typeof code !== 'string' || code.length === 0 || code.length > 4096) {
      return NextResponse.json({ error: t('embeddedSignup.codeRequired') }, { status: 400 })
    }
    if (
      typeof phone_number_id !== 'string' ||
      typeof waba_id !== 'string' ||
      !isNumericMetaId(phone_number_id) ||
      !isNumericMetaId(waba_id)
    ) {
      return NextResponse.json({ error: t('embeddedSignup.idsRequired') }, { status: 400 })
    }
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      return NextResponse.json(
        { error: t('embeddedSignup.pinRequired'), field: 'pin' },
        { status: 400 },
      )
    }

    let accessToken: string
    try {
      accessToken = await exchangeEmbeddedSignupCode({
        appId: cfg.appId,
        appSecret: cfg.appSecret,
        code,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error'
      console.error('[embedded-signup] code exchange failed:', message)
      return NextResponse.json(
        {
          error: t('embeddedSignup.codeExchangeFailed', { message }),
          meta: {
            code: err instanceof MetaApiError ? err.code : null,
            subcode: err instanceof MetaApiError ? err.subcode : null,
            fbtrace_id: err instanceof MetaApiError ? err.fbtraceId : null,
            step: 'exchange_code',
            field: null,
            message,
          },
        },
        { status: 400 },
      )
    }

    return await saveWhatsAppConnection(
      { supabase, accountId, userId },
      { phone_number_id, waba_id, access_token: accessToken, pin },
    )
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error)
    }
    console.error('Error in embedded-signup POST:', error)
    return NextResponse.json({ error: t('common.internalServerError') }, { status: 500 })
  }
}
