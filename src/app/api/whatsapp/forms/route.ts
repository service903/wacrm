// ============================================================
// GET /api/whatsapp/forms - the WhatsApp Flows ("forms") on this
// account's WhatsApp Business Account, for the inbox "Send form" picker.
//
// Forms are designed in WhatsApp Manager > Flows; this only lists them.
// Agents need it to send one, so 'agent' is the minimum role. The
// config row (and its encrypted token) is read with the service role,
// scoped to the caller's account, and the token never leaves the server.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseServiceRole } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/whatsapp/encryption'
import { listWabaFlows } from '@/lib/whatsapp/meta-api'

/** Statuses a form can be sent in ('DRAFT' only as a test send). */
const SENDABLE = new Set(['PUBLISHED', 'THROTTLED', 'DRAFT'])

export async function GET() {
  try {
    const { accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`whatsapp-forms:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config, error } = await supabaseServiceRole()
      .from('whatsapp_config')
      .select('waba_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle()

    if (error || !config?.access_token) {
      return NextResponse.json(
        { error: 'Connect WhatsApp in Settings first.' },
        { status: 400 },
      )
    }
    if (!config.waba_id) {
      return NextResponse.json(
        { error: 'The WhatsApp Business Account ID is missing in Settings > WhatsApp.' },
        { status: 400 },
      )
    }

    let flows
    try {
      flows = await listWabaFlows({
        wabaId: config.waba_id,
        accessToken: decrypt(config.access_token),
      })
    } catch (err) {
      console.error('[forms] listing flows failed:', err)
      return NextResponse.json(
        { error: 'Could not load your forms from Meta. Check the WhatsApp connection.' },
        { status: 502 },
      )
    }

    // Message and button saved on the CRM form that owns each Flow.
    const sendText = new Map<string, { message: string | null; button: string | null }>()
    const { data: crmForms } = await supabaseServiceRole()
      .from('crm_forms')
      .select('definition, flow_ids')
      .eq('account_id', accountId)
    for (const form of crmForms ?? []) {
      const def = (form.definition ?? {}) as { sendMessage?: unknown; sendButton?: unknown }
      const message = typeof def.sendMessage === 'string' && def.sendMessage.trim() ? def.sendMessage.trim() : null
      const button = typeof def.sendButton === 'string' && def.sendButton.trim() ? def.sendButton.trim() : null
      if (!message && !button) continue
      for (const flowId of (form.flow_ids as string[] | null) ?? []) sendText.set(flowId, { message, button })
    }

    return NextResponse.json({
      forms: flows
        .filter((f) => SENDABLE.has(f.status))
        .map((f) => ({
          id: f.id,
          name: f.name,
          status: f.status,
          categories: f.categories,
          message: sendText.get(f.id)?.message ?? null,
          button: sendText.get(f.id)?.button ?? null,
        })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
