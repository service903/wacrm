// ============================================================
// /api/billing (migration 072) - the customer's own CRM plan.
//   GET   price, UPI details, paid-until and past payments (any member)
//   POST  { months, utr, paidOn, note } "I have paid" (admin+)
// Works while the account is paused for non-payment, so it can be paid.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { graceOf } from "@/lib/auth/account-access";
import { hasMinRole } from "@/lib/auth/roles";
import {
  BILLING_PAYMENT_COLUMNS,
  loadBillingSettings,
  parseClaim,
  upiPayLink,
  MONTH_CHOICES,
} from "@/lib/billing/billing";
import { supabaseServiceRole } from "@/lib/supabase/admin";

export async function GET() {
  try {
    const { accountId, role, access } = await getCurrentAccount({ allowBlocked: true });
    const db = supabaseServiceRole();
    const [settings, { data: account }, { data: payments }] = await Promise.all([
      loadBillingSettings(db),
      db.from("accounts").select("name").eq("id", accountId).maybeSingle(),
      db
        .from("billing_payments")
        .select(BILLING_PAYMENT_COLUMNS)
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(24),
    ]);
    const name = (account?.name as string | undefined) ?? "";
    return NextResponse.json({
      enabled: Boolean(settings),
      operator: access.isPlatformAdmin,
      canPay: hasMinRole(role, "admin"),
      state: access.state,
      accessUntil: access.accessUntil,
      grace: graceOf(access.accessUntil),
      price: settings?.price ?? null,
      upiId: settings?.upiId ?? null,
      payee: settings?.payee ?? null,
      choices: settings
        ? MONTH_CHOICES.map((months) => ({
            months,
            amount: settings.price * months,
            link: upiPayLink(settings, settings.price * months, `CRM ${name}`.trim()),
          }))
        : [],
      payments: payments ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId, role } = await getCurrentAccount({ allowBlocked: true });
    if (!hasMinRole(role, "admin")) {
      return NextResponse.json({ error: "Only an owner or admin can send a payment." }, { status: 403 });
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = parseClaim(body);
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { claim } = parsed;

    const db = supabaseServiceRole();
    const settings = await loadBillingSettings(db);
    if (!settings) return NextResponse.json({ error: "Online payment is not set up yet. Please contact Legalright." }, { status: 400 });

    const { count } = await db
      .from("billing_payments")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("status", "pending");
    if ((count ?? 0) >= 3) {
      return NextResponse.json({ error: "You already have payments waiting to be checked. Legalright will confirm them soon." }, { status: 400 });
    }

    const { data: account } = await db.from("accounts").select("name").eq("id", accountId).maybeSingle();
    const { data, error } = await db
      .from("billing_payments")
      .insert({
        account_id: accountId,
        account_name: (account?.name as string | undefined) ?? "",
        months: claim.months,
        amount: settings.price * claim.months,
        utr: claim.utr,
        paid_on: claim.paidOn,
        note: claim.note,
        created_by: userId,
      })
      .select(BILLING_PAYMENT_COLUMNS)
      .single();
    if (error?.code === "23505") {
      return NextResponse.json({ error: "This UPI reference number was already sent." }, { status: 400 });
    }
    if (error || !data) {
      console.error("[billing] claim failed:", error);
      return NextResponse.json({ error: "Could not save. Has migration 072 been run in Supabase?" }, { status: 500 });
    }
    return NextResponse.json({ payment: data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
