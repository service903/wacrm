// ============================================================
// /api/email/threads/[id] (migration 078)
//   GET    the conversation with every message and attachment (any
//          member); opening it marks it read. Inline images (cid:) in
//          received HTML are pointed at short-lived signed links.
//   PATCH  { folder?: inbox|archive|trash, starred?: bool, unread?: bool }
//          (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { MESSAGE_COLUMNS, THREAD_COLUMNS } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface AttachmentRow {
  id: string
  message_id: string
  filename: string
  content_type: string
  size_bytes: number
  storage_path: string
  content_id: string | null
  inline: boolean
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()

    const { data: thread } = await db
      .from('email_threads')
      .select(`${THREAD_COLUMNS}, contact:contacts(id, name, email, phone)`)
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!thread) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const { data: messages } = await db
      .from('email_messages')
      .select(MESSAGE_COLUMNS)
      .eq('thread_id', id)
      .order('created_at', { ascending: true })
    const msgs = (messages ?? []) as Array<Record<string, unknown> & { id: string; body_html: string | null }>

    const { data: files } = msgs.length
      ? await db
          .from('email_attachments')
          .select('id, message_id, filename, content_type, size_bytes, storage_path, content_id, inline')
          .in('message_id', msgs.map((m) => m.id))
      : { data: [] }
    const attachments = (files ?? []) as AttachmentRow[]

    // Signed links for inline images, so the sandboxed preview can load them.
    const inlinePaths = attachments.filter((a) => a.content_id).map((a) => a.storage_path)
    const signed = new Map<string, string>()
    if (inlinePaths.length) {
      const { data } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrls(inlinePaths, 3600)
      for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl)
    }

    const out = msgs.map((m) => {
      const own = attachments.filter((a) => a.message_id === m.id)
      let html = m.body_html
      if (html) {
        for (const a of own) {
          const url = a.content_id ? signed.get(a.storage_path) : undefined
          if (url) html = html.replace(new RegExp(`cid:${escapeRegExp(a.content_id!)}`, 'gi'), url)
        }
      }
      return {
        ...m,
        body_html: html,
        attachments: own
          // Inline images already shown in the body stay out of the file list.
          .filter((a) => !(a.inline && a.content_id && m.body_html?.includes(`cid:${a.content_id}`)))
          .map((a) => ({
            id: a.id,
            filename: a.filename,
            content_type: a.content_type,
            size_bytes: a.size_bytes,
            url: privateFileUrl(a.storage_path),
          })),
      }
    })

    if ((thread as { unread: boolean }).unread) {
      await db.from('email_threads').update({ unread: false }).eq('id', id)
      ;(thread as { unread: boolean }).unread = false
    }

    return NextResponse.json({ thread, messages: out })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

    const update: Record<string, unknown> = {}
    if (typeof body.folder === 'string' && ['inbox', 'archive', 'trash'].includes(body.folder)) update.folder = body.folder
    if (typeof body.starred === 'boolean') update.starred = body.starred
    if (typeof body.unread === 'boolean') update.unread = body.unread
    if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })

    const { data, error } = await supabaseAdmin()
      .from('email_threads')
      .update(update)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(THREAD_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ thread: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
