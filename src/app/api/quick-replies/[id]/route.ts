import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/api/v1/pagination'
import {
  resolveQuickReplyPatch,
  type StoredQuickReply,
} from '@/lib/quick-replies/patch'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function notFound() {
  return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
}

// Update / delete a single quick reply. Quick replies are account-
// shared, so every mutation is scoped by `account_id` (the service-role
// client bypasses the agent-gated RLS, so both the role check and the
// account scope are enforced here).

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }
  if (!isUuid(id)) return notFound()

  const { data: stored, error: loadError } = await supabaseAdmin()
    .from('quick_replies')
    .select('kind, content_text, interactive_payload')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (loadError) return NextResponse.json({ error: loadError.message }, { status: 500 })
  if (!stored) return notFound()

  // A saved file (migration 106): only its name and caption change.
  if ((stored as { kind: string }).kind === 'document') {
    const update: Record<string, unknown> = {}
    if (typeof body.title === 'string') {
      const title = body.title.trim()
      if (!title) return NextResponse.json({ error: t('common.titleEmpty') }, { status: 400 })
      update.title = title.slice(0, 120)
    }
    if ('content_text' in body) {
      update.content_text = typeof body.content_text === 'string' && body.content_text.trim() ? body.content_text.trim().slice(0, 1024) : null
    }
    if (Object.keys(update).length === 0) return NextResponse.json({ ok: true })
    const { error } = await supabaseAdmin().from('quick_replies').update(update).eq('id', id).eq('account_id', ctx.accountId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  const patch = resolveQuickReplyPatch(body, stored as StoredQuickReply)
  if (!patch.ok) return NextResponse.json({ error: patch.error }, { status: 400 })

  if (Object.keys(patch.update).length === 0) {
    return NextResponse.json({ ok: true })
  }

  const { error } = await supabaseAdmin()
    .from('quick_replies')
    .update(patch.update)
    .eq('id', id)
    .eq('account_id', ctx.accountId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return notFound()

  const { data: deleted, error } = await supabaseAdmin()
    .from('quick_replies')
    .delete()
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .select('*')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!deleted || deleted.length === 0) return notFound()
  // A saved file goes with its quick reply (migration 106).
  const path = (deleted[0] as { media_path?: string | null }).media_path
  if (path && path.startsWith(`account-${ctx.accountId}/library/`)) {
    await supabaseAdmin().storage.from('chat-media').remove([path]).catch(() => {})
  }
  return NextResponse.json({ ok: true })
}
