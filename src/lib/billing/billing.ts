/**
 * CRM billing by UPI (migration 072).
 *
 * The customer pays the monthly fee to the operator's UPI ID, then sends
 * the UPI reference number (UTR). The operator approves it on the
 * Platform page, which moves the account's access_until forward by the
 * months paid. Pure helpers here; the routes do the reads and writes.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { GRACE_DAYS } from "@/lib/auth/account-access";

export const MONTH_CHOICES = [1, 3, 6, 12] as const;
const DAY_MS = 86_400_000;

export type BillingPlan = "starter" | "growth";
export const BILLING_PLANS: readonly BillingPlan[] = ["starter", "growth"];
export const PLAN_NAMES: Record<BillingPlan, string> = { starter: "Starter", growth: "Growth" };

export function isBillingPlan(v: unknown): v is BillingPlan {
  return v === "starter" || v === "growth";
}

export interface BillingSettings {
  /** Starter monthly price in paise. */
  price: number;
  /** Growth monthly price in paise; null until the operator sets it. */
  priceGrowth: number | null;
  upiId: string;
  payee: string;
}

/** Monthly price of a plan, or null when that plan has no price yet. */
export function monthlyPrice(s: BillingSettings, plan: BillingPlan): number | null {
  return plan === "growth" ? s.priceGrowth : s.price;
}

/** Months charged for a period: a year costs 10 months (2 months free). */
export function billedMonths(months: number): number {
  return months === 12 ? 10 : months;
}

export function amountFor(monthly: number, months: number): number {
  return monthly * billedMonths(months);
}

export interface BillingPaymentRow {
  id: string;
  account_id: string | null;
  account_name: string;
  plan: BillingPlan;
  months: number;
  amount: number;
  utr: string;
  paid_on: string;
  status: "pending" | "approved" | "rejected";
  note: string;
  review_note: string;
  period_start: string | null;
  period_end: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export const BILLING_PAYMENT_COLUMNS =
  "id, account_id, account_name, plan, months, amount, utr, paid_on, status, note, review_note, period_start, period_end, reviewed_at, created_at";

export const UPI_ID_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;

/** Billing is on only when a price and a UPI ID are set. Service-role client. */
export async function loadBillingSettings(db: SupabaseClient): Promise<BillingSettings | null> {
  const { data } = await db.from("platform_settings").select("*").maybeSingle();
  const price = Number(data?.billing_price);
  const upiId = typeof data?.billing_upi_id === "string" ? data.billing_upi_id : "";
  if (!Number.isInteger(price) || price <= 0 || !UPI_ID_RE.test(upiId)) return null;
  const payee = typeof data?.billing_payee === "string" && data.billing_payee.trim() ? data.billing_payee.trim() : "Legalright";
  const growth = Number(data?.billing_price_growth);
  return { price, priceGrowth: Number.isInteger(growth) && growth > 0 ? growth : null, upiId, payee };
}

/** The link UPI apps open: pay this ID this amount with this note. */
export function upiPayLink(s: BillingSettings, amountPaise: number, note: string): string {
  const params = [
    // The ID is checked against UPI_ID_RE, so it is safe as is; some UPI
    // apps do not decode an escaped "@".
    `pa=${s.upiId}`,
    `pn=${encodeURIComponent(s.payee)}`,
    `am=${(amountPaise / 100).toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(note.slice(0, 50))}`,
  ];
  return `upi://pay?${params.join("&")}`;
}

/** Today in India, YYYY-MM-DD. */
export function indiaToday(now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now));
}

export interface BillingClaim {
  months: number;
  utr: string;
  paidOn: string;
  note: string;
}

/** Checks what the customer typed after paying. */
export function parseClaim(body: Record<string, unknown> | null, now = Date.now()): { claim: BillingClaim } | { error: string } {
  const months = Number(body?.months);
  if (!(MONTH_CHOICES as readonly number[]).includes(months)) return { error: "Choose how many months you paid for." };
  const utr = typeof body?.utr === "string" ? body.utr.replace(/\s+/g, "").toUpperCase() : "";
  if (!/^[A-Z0-9]{6,35}$/.test(utr)) {
    return { error: "Enter the UPI reference number (UTR) from your UPI app. It is usually 12 digits." };
  }
  const paidOn = typeof body?.paidOn === "string" ? body.paidOn : "";
  const today = indiaToday(now);
  const oldest = indiaToday(now - 60 * DAY_MS);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today || paidOn < oldest) {
    return { error: "Enter the date you paid (within the last 60 days)." };
  }
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 300) : "";
  return { claim: { months, utr, paidOn, note } };
}

/** Adds whole calendar months to a YYYY-MM-DD date (31 Jan + 1 = 28/29 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * The new paid-until after a payment for `months`. A renewal paid on
 * time or within the grace days continues from the old end date; after
 * a longer gap (or with no end date) it starts today. Ends at the end of
 * that day in India.
 */
export function extendAccess(
  accessUntil: string | null,
  months: number,
  now = Date.now(),
): { start: string; end: string } {
  const until = accessUntil ? Date.parse(accessUntil) : NaN;
  const continues = Number.isFinite(until) && until + GRACE_DAYS * DAY_MS > now;
  const startMs = continues ? until : now;
  const startDay = indiaToday(startMs);
  const endDay = addMonths(startDay, months);
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(`${endDay}T23:59:59+05:30`).toISOString(),
  };
}
