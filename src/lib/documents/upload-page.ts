// The public upload page's data (migration 087). Server only. Found by
// the secret token in the link; shows only the deal title, the business
// name and the document names with their state. Never the files.

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'

import { DOC_TOKEN_RE, type DealChecklistItem } from './checklists'

export interface UploadPageData {
  business: string
  dealTitle: string
  listName: string
  customerName: string | null
  complete: boolean
  items: { id: string; label: string; required: boolean; status: DealChecklistItem['status']; note: string | null }[]
}

export interface UploadList {
  id: string
  account_id: string
  deal_id: string
  name: string
  completed_at: string | null
}

export async function loadUploadList(db: SupabaseClient, token: string): Promise<UploadList | null> {
  if (!DOC_TOKEN_RE.test(token)) return null
  const { data } = await db
    .from('deal_checklists')
    .select('id, account_id, deal_id, name, completed_at')
    .eq('upload_token', token)
    .maybeSingle()
  if (!data) return null
  const list = data as UploadList
  if (isBlocked(await getAccountAccessState(db, list.account_id))) return null
  return list
}

export async function uploadPageData(db: SupabaseClient, list: UploadList): Promise<UploadPageData> {
  const [{ data: deal }, { data: items }, { data: inv }, { data: acc }] = await Promise.all([
    db.from('deals').select('title, status, contact:contacts(name)').eq('id', list.deal_id).maybeSingle(),
    db.from('deal_checklist_items').select('id, label, required, status, note, position').eq('checklist_id', list.id).order('position'),
    db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', list.account_id).maybeSingle(),
    db.from('accounts').select('name').eq('id', list.account_id).maybeSingle(),
  ])
  const d = deal as { title: string; contact: { name: string | null } | null } | null
  const s = inv as { trade_name?: string | null; legal_name?: string | null } | null
  return {
    business: s?.trade_name || s?.legal_name || (acc as { name?: string } | null)?.name || '',
    dealTitle: d?.title ?? list.name,
    listName: list.name,
    customerName: d?.contact?.name?.trim().split(/\s+/)[0] ?? null,
    complete: Boolean(list.completed_at),
    items: ((items ?? []) as UploadPageData['items']).map(({ id, label, required, status, note }) => ({ id, label, required, status, note })),
  }
}
