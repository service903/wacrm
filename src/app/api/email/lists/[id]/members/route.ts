// ============================================================
// /api/email/lists/[id]/members (migration 082)
//   POST   add addresses (agent+), any of:
//            { members: [{ email, name? }] }  typed or from a CSV file
//            { tag_ids: [...] }   contacts with these tags that have an email
//            { all_contacts: true }  every contact that has an email
//          Addresses already on the list are left as they are; an
//          address that matches a contact is linked to it.
//   DELETE { ids: [...] }  remove addresses from the list (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import {
  CampaignError,
  dedupeMembers,
  resolveAudience,
  uuidOrNull,
  type AudienceMember,
} from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { fetchAllInChunks } from '@/lib/supabase/paged-query'

export const maxDuration = 60

type Ctx = { params: Promise<{ id: string }> }
const MAX_ADD = 50_000

export async function POST(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    const { data: list } = await db.from('email_lists').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!list) return notFound()
    const body = await readJson(request)

    let incoming: AudienceMember[] = []
    let invalid = 0
    if (Array.isArray(body.members)) {
      if (body.members.length > MAX_ADD) throw new CampaignError(`Add at most ${MAX_ADD} addresses at a time.`)
      const typed = (body.members as unknown[]).map((m) => {
        const o = (m && typeof m === 'object' ? m : { email: m }) as Record<string, unknown>
        return { email: String(o.email ?? ''), name: String(o.name ?? '').slice(0, 200), contact_id: null }
      })
      incoming = dedupeMembers(typed)
      invalid = typed.filter((t) => t.email.trim()).length - incoming.length
    } else if (body.all_contacts === true) {
      incoming = await resolveAudience(db, accountId, { type: 'all', tag_ids: [], list_ids: [] })
    } else if (Array.isArray(body.tag_ids)) {
      const tagIds = (body.tag_ids as unknown[]).map(uuidOrNull).filter((x): x is string => Boolean(x))
      if (tagIds.length === 0) throw new CampaignError('Pick at least one tag.')
      incoming = await resolveAudience(db, accountId, { type: 'tags', tag_ids: tagIds, list_ids: [] })
    } else {
      throw new CampaignError('Nothing to add.')
    }
    if (incoming.length > MAX_ADD) throw new CampaignError(`Add at most ${MAX_ADD} addresses at a time.`)

    // Link typed addresses to contacts with the same email.
    const unlinked = incoming.filter((m) => !m.contact_id).map((m) => m.email)
    if (unlinked.length) {
      const contacts = await fetchAllInChunks<{ id: string; email: string; name: string | null }, string>(
        unlinked,
        (slice, from, to) =>
          db.from('contacts').select('id, email, name').eq('account_id', accountId).in('email', slice).order('id').range(from, to),
      )
      const byEmail = new Map(contacts.map((c) => [c.email.toLowerCase(), c]))
      incoming = incoming.map((m) => {
        const c = m.contact_id ? null : byEmail.get(m.email)
        return c ? { ...m, contact_id: c.id, name: m.name || c.name || '' } : m
      })
    }

    let added = 0
    for (let i = 0; i < incoming.length; i += 500) {
      const rows = incoming.slice(i, i + 500).map((m) => ({
        account_id: accountId,
        list_id: id,
        email: m.email,
        name: (m.name ?? '').slice(0, 200),
        contact_id: m.contact_id,
      }))
      const { data, error } = await db
        .from('email_list_members')
        .upsert(rows, { onConflict: 'list_id,email', ignoreDuplicates: true })
        .select('id')
      if (error) throw error
      added += data?.length ?? 0
    }

    return NextResponse.json({ added, already: incoming.length - added, invalid })
  })
}

export async function DELETE(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).map(uuidOrNull).filter((x): x is string => Boolean(x)) : []
    if (ids.length === 0) throw new CampaignError('Pick the addresses to remove.')
    const db = supabaseAdmin()
    let removed = 0
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db
        .from('email_list_members')
        .delete()
        .eq('list_id', id)
        .eq('account_id', accountId)
        .in('id', ids.slice(i, i + 200))
        .select('id')
      if (error) throw error
      removed += data?.length ?? 0
    }
    return NextResponse.json({ removed })
  })
}
