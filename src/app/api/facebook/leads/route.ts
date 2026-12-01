// ============================================================
// GET /api/facebook/leads?days=30 - Facebook / Instagram lead-form
// leads for the "Ad leads" page (migration 066). Any member may read,
// through their RLS client, scoped to their account.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

const ALLOWED_DAYS = new Set([7, 30, 90, 365])

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const raw = Number(new URL(request.url).searchParams.get('days') ?? 30)
    const days = ALLOWED_DAYS.has(raw) ? raw : 30
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    const { data, error } = await supabase
      .from('facebook_leads')
      .select('id, contact_id, page_name, form_name, full_name, phone, email, fields, created_at')
      .eq('account_id', accountId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) {
      return NextResponse.json(
        { error: 'Could not load Facebook leads. Has migration 066 been run in Supabase?' },
        { status: 500 },
      )
    }
    const leads = (data ?? []).map((l) => ({
      id: l.id,
      contactId: l.contact_id,
      page: l.page_name,
      form: l.form_name,
      name: l.full_name,
      phone: l.phone,
      email: l.email,
      fields: Array.isArray(l.fields) ? l.fields : [],
      at: l.created_at,
    }))
    const byForm = new Map<string, number>()
    for (const l of leads) {
      const key = l.form ?? 'Lead form'
      byForm.set(key, (byForm.get(key) ?? 0) + 1)
    }
    return NextResponse.json({
      days,
      total: leads.length,
      forms: [...byForm.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      leads,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
