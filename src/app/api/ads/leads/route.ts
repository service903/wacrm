// ============================================================
// GET /api/ads/leads?days=30 — Click-to-WhatsApp ad leads (migration 065)
// for the "Ad leads" page: one row per ad with its lead count, plus the
// most recent leads. Any member may read. Through the caller's RLS
// client, scoped to their account.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { summarizeAdLeads, type AdReferralRow } from "@/lib/ads/summary";

const ALLOWED_DAYS = new Set([7, 30, 90, 365]);
const MAX_ROWS = 5000;

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const raw = Number(new URL(request.url).searchParams.get("days") ?? 30);
    const days = ALLOWED_DAYS.has(raw) ? raw : 30;
    const since = new Date(Date.now() - days * 86_400_000).toISOString();

    const { data, error } = await supabase
      .from("ad_referrals")
      .select(
        "id, contact_id, conversation_id, source_type, source_id, source_url, headline, created_at, contact:contacts(name, phone)",
      )
      .eq("account_id", accountId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS);
    if (error) {
      console.error("[ads] leads query failed:", error);
      return NextResponse.json(
        { error: "Could not load ad leads. Has migration 065 been run in Supabase?" },
        { status: 500 },
      );
    }

    return NextResponse.json({ days, ...summarizeAdLeads((data ?? []) as unknown as AdReferralRow[]) });
  } catch (err) {
    return toErrorResponse(err);
  }
}
