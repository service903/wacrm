/**
 * Account access (migration 064): the operator can pause a customer
 * account or give it an end date (trial / paid-until). Pure helpers plus
 * a service-role lookup for code that has no user session (webhook,
 * public API).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type AccessState = "active" | "paused" | "expired";

export interface AccessFields {
  suspended_at?: string | null;
  access_until?: string | null;
}

/** Days before the end date when customers start seeing a reminder. */
export const EXPIRY_WARNING_DAYS = 7;

/**
 * Days after the end date when the CRM still works (migration 072), with
 * a "please pay" banner. After that the account pauses until it is paid.
 */
export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

export function accessStateOf(row: AccessFields | null | undefined, now = Date.now()): AccessState {
  if (!row) return "active";
  if (row.suspended_at) return "paused";
  if (row.access_until) {
    const until = Date.parse(row.access_until);
    if (Number.isFinite(until) && until + GRACE_DAYS * DAY_MS <= now) return "expired";
  }
  return "active";
}

/**
 * Past the end date but still within the grace days: when the account
 * pauses, and how many days are left. Null otherwise.
 */
export function graceOf(
  accessUntil: string | null | undefined,
  now = Date.now(),
): { pausesOn: string; daysLeft: number } | null {
  if (!accessUntil) return null;
  const until = Date.parse(accessUntil);
  if (!Number.isFinite(until) || until > now) return null;
  const pauses = until + GRACE_DAYS * DAY_MS;
  if (pauses <= now) return null;
  return { pausesOn: new Date(pauses).toISOString(), daysLeft: Math.max(1, Math.ceil((pauses - now) / DAY_MS)) };
}

export function isBlocked(state: AccessState): boolean {
  return state !== "active";
}

/** Whole days left until `access_until`, or null when there's no end date. */
export function daysLeft(accessUntil: string | null | undefined, now = Date.now()): number | null {
  if (!accessUntil) return null;
  const until = Date.parse(accessUntil);
  if (!Number.isFinite(until)) return null;
  return Math.max(0, Math.ceil((until - now) / 86_400_000));
}

/** Customer-facing explanation for a blocked account. */
export function blockedMessage(state: AccessState): string {
  return state === "expired"
    ? "Your Legalright CRM plan has ended. Please pay on the Billing page or contact Legalright to renew."
    : "Your Legalright CRM account is paused. Please contact Legalright to continue.";
}

/**
 * Access state of an account, read with a service-role client. Fails
 * open ("active") when the row can't be read - e.g. before migration 064
 * is applied - so an outage here never silently drops customer traffic.
 */
export async function getAccountAccessState(
  db: SupabaseClient,
  accountId: string,
): Promise<AccessState> {
  try {
    const { data, error } = await db.from("accounts").select("*").eq("id", accountId).maybeSingle();
    if (error || !data) return "active";
    return accessStateOf(data as AccessFields);
  } catch {
    return "active";
  }
}

/**
 * "YYYY-MM-DD" > end of that day (UTC+5:30 ≈ India) as ISO; null clears.
 * undefined = invalid input.
 */
export function parseAccessUntil(raw: unknown): string | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const d = new Date(`${raw}T23:59:59+05:30`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
}
