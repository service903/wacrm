import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'
import type { TemplateButton, TemplateSampleValues } from '@/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { createClient } from '@supabase/supabase-js'
import { parseMetaCarousel } from '@/lib/whatsapp/template-carousel'
import { mirrorTemplateHeaderSample } from '@/lib/whatsapp/template-header-mirror'
import type { MirrorStorage } from '@/lib/whatsapp/mirror-inbound-media'
import { isDemoPhoneNumberId } from '@/lib/whatsapp/demo-whatsapp'

// Service-role storage for the header-media copy: the chat-media bucket's
// INSERT policy is written for browser uploads, and the inbound webhook
// already mirrors media through the service role the same way.
let _adminStorage: MirrorStorage | null = null
function adminStorage(): MirrorStorage {
  if (!_adminStorage) {
    _adminStorage = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    ).storage as unknown as MirrorStorage
  }
  return _adminStorage
}

const t = getT('Api')

/**
 * Sync message templates from Meta > local message_templates table.
 *
 * The local catalog stores Meta's status enum verbatim (APPROVED /
 * PENDING / REJECTED / PAUSED / DISABLED / IN_APPEAL / PENDING_DELETION)
 * so the edit / resubmit / delete flows can distinguish recoverable
 * states (PAUSED) from terminal ones (DISABLED) and so webhook events
 * land 1:1 without a translation table.
 *
 * Locally-created templates (no Meta counterpart) are NOT deleted -
 * they remain visible so the user can notice drift and clean up.
 */

const META_API_VERSION = 'v21.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

interface MetaButton {
  type: string
  text: string
  url?: string
  phone_number?: string
  example?: string[] | string
  flow_id?: string | number
}

interface MetaTemplateComponent {
  type: string
  text?: string
  format?: string
  buttons?: MetaButton[]
  example?: {
    header_text?: string[]
    header_handle?: string[]
    body_text?: string[][]
  }
}

interface MetaTemplate {
  id: string
  name: string
  language: string
  status: string
  category: string
  components?: MetaTemplateComponent[]
  quality_score?: { score?: string } | string
}

function normalizeCategory(
  meta: string,
): 'Marketing' | 'Utility' | 'Authentication' {
  const upper = meta.toUpperCase()
  if (upper === 'UTILITY') return 'Utility'
  if (upper === 'AUTHENTICATION') return 'Authentication'
  return 'Marketing'
}

function normalizeQualityScore(
  raw: MetaTemplate['quality_score'],
): 'GREEN' | 'YELLOW' | 'RED' | null {
  const score =
    typeof raw === 'string' ? raw : raw?.score ? String(raw.score) : null
  if (!score) return null
  const upper = score.toUpperCase()
  return upper === 'GREEN' || upper === 'YELLOW' || upper === 'RED'
    ? (upper as 'GREEN' | 'YELLOW' | 'RED')
    : null
}

function parseButtons(metaButtons: MetaButton[] | undefined): TemplateButton[] {
  if (!metaButtons?.length) return []
  const out: TemplateButton[] = []
  for (const b of metaButtons) {
    switch (b.type?.toUpperCase()) {
      case 'QUICK_REPLY':
        out.push({ type: 'QUICK_REPLY', text: b.text })
        break
      case 'URL':
        out.push({
          type: 'URL',
          text: b.text,
          url: b.url ?? '',
          example: Array.isArray(b.example) ? b.example[0] : b.example,
        })
        break
      case 'PHONE_NUMBER':
        out.push({
          type: 'PHONE_NUMBER',
          text: b.text,
          phone_number: b.phone_number ?? '',
        })
        break
      case 'COPY_CODE':
        out.push({
          type: 'COPY_CODE',
          text: b.text,
          example: Array.isArray(b.example) ? b.example[0] ?? '' : b.example ?? '',
        })
        break
      case 'FLOW':
        if (b.flow_id) {
          out.push({ type: 'FLOW', text: b.text, flow_id: String(b.flow_id) })
        }
        break
      // OTP etc - out of scope; drop silently.
    }
  }
  return out
}

function extractSampleValues(
  body: MetaTemplateComponent | undefined,
  header: MetaTemplateComponent | undefined,
): TemplateSampleValues | null {
  // Meta returns body_text as a 2D array - one row per example set.
  // We take the first row (most templates have exactly one).
  const bodySample = body?.example?.body_text?.[0]
  const headerSample = header?.example?.header_text
  if (!bodySample?.length && !headerSample?.length) return null
  const sv: TemplateSampleValues = {}
  if (bodySample?.length) sv.body = bodySample
  if (headerSample?.length) sv.header = headerSample
  return sv
}

export async function POST() {
  try {
    // Syncing rewrites the account-wide template catalog, which is
    // settings-class data: `canEditSettings` and the message_templates
    // insert/update RLS policies (migration 017) both require 'admin'.
    // Resolving account_id off the profile only proved membership.
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .single()

    if (configError || !config) {
      return NextResponse.json(
        {
          error:
            t('common.whatsappNotConfiguredConnect'),
        },
        { status: 400 },
      )
    }

    // Demo company: nothing to fetch from Meta, and the demo templates
    // must stay as they are.
    if (isDemoPhoneNumberId(config.phone_number_id)) {
      return NextResponse.json({
        success: true,
        total: 0,
        inserted: 0,
        updated: 0,
        headersSaved: 0,
        errors: [],
        truncated: false,
      })
    }

    if (!config.waba_id) {
      return NextResponse.json(
        {
          error:
            t('common.wabaIdMissing'),
        },
        { status: 400 },
      )
    }

    const accessToken = decrypt(config.access_token)

    const metaTemplates: MetaTemplate[] = []
    let nextUrl:
      | string
      | null = `${META_API_BASE}/${config.waba_id}/message_templates?limit=100&fields=id,name,language,status,category,components,quality_score`
    const PAGE_CAP = 20
    let pageCount = 0

    while (nextUrl && pageCount < PAGE_CAP) {
      pageCount++
      const metaRes: Response = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })

      if (!metaRes.ok) {
        let metaErr = t('templates.metaApiStatus', { status: metaRes.status })
        try {
          const body = await metaRes.json()
          if (body?.error?.message) metaErr = body.error.message
        } catch {
          // response wasn't JSON - keep the fallback
        }
        return NextResponse.json({ error: metaErr }, { status: 502 })
      }

      const metaBody: {
        data?: MetaTemplate[]
        paging?: { next?: string }
      } = await metaRes.json()
      if (metaBody.data) metaTemplates.push(...metaBody.data)
      nextUrl = metaBody.paging?.next ?? null
    }

    let inserted = 0
    let updated = 0
    let headersSaved = 0
    const errors: { name: string; language: string; message: string }[] = []

    for (const t of metaTemplates) {
      const body = (t.components ?? []).find((c) => c.type === 'BODY')
      const header = (t.components ?? []).find((c) => c.type === 'HEADER')
      const footer = (t.components ?? []).find((c) => c.type === 'FOOTER')
      const buttons = (t.components ?? []).find((c) => c.type === 'BUTTONS')
      const carouselCards = parseMetaCarousel(
        (t.components ?? []).find((c) => String(c.type).toUpperCase() === 'CAROUSEL'),
      )

      const parsedButtons = parseButtons(buttons?.buttons)
      const sampleValues = extractSampleValues(body, header)

      const headerFormat = header?.format?.toUpperCase()
      const headerType =
        headerFormat === 'TEXT' ||
        headerFormat === 'IMAGE' ||
        headerFormat === 'VIDEO' ||
        headerFormat === 'DOCUMENT'
          ? headerFormat.toLowerCase()
          : null

      const row = {
        // Account tenancy. account_id is NOT NULL on message_templates
        // post-017, so an INSERT without it errors.
        account_id: accountId,
        name: t.name,
        category: normalizeCategory(t.category),
        language: t.language,
        header_type: headerType,
        header_content: header?.text ?? null,
        header_handle: header?.example?.header_handle?.[0] ?? null,
        body_text: body?.text ?? '',
        footer_text: footer?.text ?? null,
        buttons: parsedButtons.length ? parsedButtons : null,
        carousel_cards: carouselCards,
        sample_values: sampleValues,
        status: normalizeStatus(t.status),
        meta_template_id: t.id,
        quality_score: normalizeQualityScore(t.quality_score),
        updated_at: new Date().toISOString(),
      }

      const { data: matches, error: lookupErr } = await supabase
        .from('message_templates')
        .select('id, header_media_url, carousel_cards')
        .eq('account_id', accountId)
        .eq('name', t.name)
        .eq('language', t.language)
        .order('updated_at', { ascending: false })
        .order('id')
        .limit(1)
      const existing = matches?.[0]

      // Media header with no sendable link yet (template made in Odoo /
      // WhatsApp Manager): keep a permanent copy of Meta's sample so
      // broadcasts can send it without a link pasted by hand. Never
      // overwrites a link the account already set.
      const mediaPatch: { header_media_url?: string } = {}
      if (
        !lookupErr &&
        (headerType === 'image' || headerType === 'video' || headerType === 'document') &&
        !existing?.header_media_url
      ) {
        const mirrored = await mirrorTemplateHeaderSample({
          storage: adminStorage(),
          accountId,
          templateName: t.name,
          language: t.language,
          sampleUrl: row.header_handle,
        })
        if (mirrored) {
          mediaPatch.header_media_url = mirrored
          headersSaved++
        }
      }

      // Carousel cards: keep the media links the CRM already has (cards
      // made here); otherwise save a permanent copy of Meta's samples.
      if (!lookupErr && carouselCards) {
        const known = Array.isArray(existing?.carousel_cards) ? existing.carousel_cards : []
        for (let i = 0; i < carouselCards.length; i++) {
          const prev = known[i] as { media_url?: string } | undefined
          if (prev?.media_url && known.length === carouselCards.length) {
            carouselCards[i].media_url = prev.media_url
            continue
          }
          const mirrored = await mirrorTemplateHeaderSample({
            storage: adminStorage(),
            accountId,
            templateName: `${t.name}_card${i + 1}`,
            language: t.language,
            sampleUrl: carouselCards[i].header_handle ?? null,
          })
          if (mirrored) {
            carouselCards[i].media_url = mirrored
            headersSaved++
          }
        }
      }

      if (lookupErr) {
        errors.push({
          name: t.name,
          language: t.language,
          message: lookupErr.message,
        })
        continue
      }

      if (existing?.id) {
        const { error: updErr } = await supabase
          .from('message_templates')
          .update({ ...row, ...mediaPatch })
          .eq('id', existing.id)
        if (updErr) {
          errors.push({
            name: t.name,
            language: t.language,
            message: updErr.message,
          })
        } else {
          updated++
        }
      } else {
        const { error: insErr } = await supabase
          .from('message_templates')
          .insert({ ...row, ...mediaPatch, user_id: userId })
        if (insErr) {
          errors.push({
            name: t.name,
            language: t.language,
            message: insErr.message,
          })
        } else {
          inserted++
        }
      }
    }

    return NextResponse.json({
      success: errors.length === 0,
      total: metaTemplates.length,
      inserted,
      updated,
      headersSaved,
      errors,
      truncated: pageCount >= PAGE_CAP && nextUrl !== null,
    })
  } catch (error) {
    // Auth failures map to 401/403 rather than being folded into the
    // generic 500 below, which surfaces `error.message` as a sync failure.
    if (
      error instanceof UnauthorizedError ||
      error instanceof ForbiddenError
    ) {
      return toErrorResponse(error)
    }
    console.error('Error syncing WhatsApp templates:', error)
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.syncFailed'),
      },
      { status: 500 },
    )
  }
}
