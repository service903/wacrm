// ============================================================
// /api/email/threads (migration 078)
//   GET ?folder=inbox|starred|sent|archive|trash &q= &contact_id= &before=
//       a page of conversations, newest first (any member), with the
//       unread count for the Inbox.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { emailConfigured } from '@/lib/email/resend'
import { THREAD_COLUMNS } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const PAGE = 50
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FOLDERS = new Set(['inbox', 'starred', 'sent', 'archive', 'trash'])

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const folder = FOLDERS.has(url.searchParams.get('folder') ?? '') ? url.searchParams.get('folder')! : 'inbox'
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
    const contactId = url.searchParams.get('contact_id')
    const before = url.searchParams.get('before')
    const db = supabaseAdmin()

    let query = db
      .from('email_threads')
      .select(`${THREAD_COLUMNS}, contact:contacts(id, name, email)`)
      .eq('account_id', accountId)
      .order('last_message_at', { ascending: false })
      .limit(PAGE + 1)

    if (contactId && UUID_RE.test(contactId)) {
      query = query.eq('contact_id', contactId).neq('folder', 'trash')
    } else if (folder === 'inbox') {
      query = query.eq('folder', 'inbox').eq('has_inbound', true)
    } else if (folder === 'starred') {
      query = query.eq('starred', true).neq('folder', 'trash')
    } else if (folder === 'sent') {
      query = query.eq('has_outbound', true).neq('folder', 'trash')
    } else {
      query = query.eq('folder', folder)
    }
    if (before && !Number.isNaN(Date.parse(before))) query = query.lt('last_message_at', before)
    if (q) {
      // Subject, preview text and addresses. Commas and brackets would
      // break PostgREST's or() syntax, so they are dropped from the term.
      const term = q.replace(/[,()*\\%_]/g, ' ').trim()
      if (term) {
        const like = `%${term}%`
        query = query.or(`subject.ilike.${like},snippet.ilike.${like},participants.cs.{${term.toLowerCase()}}`)
      }
    }

    const { data, error } = await query
    if (error) throw error
    const rows = data ?? []

    const { count } = await db
      .from('email_threads')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('folder', 'inbox')
      .eq('has_inbound', true)
      .eq('unread', true)

    return NextResponse.json({
      configured: emailConfigured(),
      threads: rows.slice(0, PAGE),
      hasMore: rows.length > PAGE,
      unreadInbox: count ?? 0,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
