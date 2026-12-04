// ============================================================
// Outbound webhook delivery.
//
// `dispatchWebhookEvent` finds the account's active endpoints
// subscribed to an event, signs one JSON payload, and POSTs it to
// each in parallel. It is best-effort and never throws - callers fire
// it from the inbound webhook's `after()` block, where a failed
// delivery must not affect the 200 OK returned to Meta.
//
// Delivery semantics (documented in docs/public-api.md):
//   - At-most-once per event, single attempt with a short timeout.
//   - Each consecutive failure bumps `failure_count`; once it crosses
//     MAX_CONSECUTIVE_FAILURES the endpoint is auto-disabled
//     (`is_active = false`) so a dead sink stops being hit. A success
//     resets the counter and stamps `last_delivery_at`.
//   - Durable retry-with-backoff would need a queue/worker (a
//     follow-up); in-process retries inside `after()` would burn the
//     route's duration budget without a real durability guarantee.
// ============================================================

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt } from '@/lib/whatsapp/encryption';
import { buildSignatureHeader } from '@/lib/webhooks/sign';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import type { WebhookEvent } from '@/lib/webhooks/events';

/** Per-endpoint HTTP timeout. Kept short - this runs in `after()`. */
export const DELIVERY_TIMEOUT_MS = 5000;

/**
 * Google Apps Script web apps (the Google Sheets integration) start
 * slowly and answer a POST with a 302 to script.googleusercontent.com
 * once doPost has run. Give them longer, and count that redirect as
 * delivered - it's never followed, so the SSRF stance is unchanged.
 * Form answers with uploads take longest: the script copies each file
 * into Drive before it answers (the row itself is written first).
 */
export const APPS_SCRIPT_TIMEOUT_MS = 30000;

export function isAppsScriptUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'script.google.com' && u.pathname.startsWith('/macros/s/');
  } catch {
    return false;
  }
}

export function isDelivered(url: string, status: number): boolean {
  if (status >= 200 && status < 300) return true;
  return isAppsScriptUrl(url) && (status === 302 || status === 303);
}

/**
 * Apps Script answers a POST with a redirect to this host, where the
 * script's JSON reply waits. Only this fixed Google host is ever
 * followed, so the SSRF stance is unchanged.
 */
const APPS_SCRIPT_REPLY_HOST = 'script.googleusercontent.com';
const REPLY_TIMEOUT_MS = 8000;
const MAX_REPLY_BYTES = 16 * 1024;

/** The script's JSON reply behind an Apps Script redirect, or null. */
async function readAppsScriptReply(location: string | null): Promise<unknown> {
  if (!location) return null;
  let u: URL;
  try {
    u = new URL(location);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== APPS_SCRIPT_REPLY_HOST) return null;
  try {
    const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(REPLY_TIMEOUT_MS) });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > MAX_REPLY_BYTES) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Auto-disable an endpoint after this many consecutive failures. */
export const MAX_CONSECUTIVE_FAILURES = 15;

interface EndpointRow {
  id: string;
  url: string;
  secret: string;
}

/**
 * Deliver `event` (+ `data`) to every active endpoint of `accountId`
 * subscribed to it. Never throws. Returns the JSON replies of Google
 * Sheets scripts that answered (other endpoints' bodies are not read).
 */
export async function dispatchWebhookEvent(
  db: SupabaseClient,
  accountId: string,
  event: WebhookEvent,
  data: unknown
): Promise<unknown[]> {
  try {
    const { data: rows, error } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .contains('events', [event]);

    if (error || !rows || rows.length === 0) return [];

    // Sign the exact bytes we send so a receiver can recompute the
    // HMAC over the raw request body. `id` is a per-delivery uuid the
    // receiver can dedupe on (deliveries are at-least-once and may
    // repeat / arrive out of order).
    const payload = JSON.stringify({
      id: randomUUID(),
      event,
      occurred_at: new Date().toISOString(),
      account_id: accountId,
      data,
    });
    const tsSeconds = Math.floor(Date.now() / 1000);

    const results = await Promise.allSettled(
      (rows as EndpointRow[]).map((row) =>
        deliverOne(db, row, event, payload, tsSeconds)
      )
    );
    return results
      .map((r) => (r.status === 'fulfilled' ? r.value.reply : null))
      .filter((r) => r !== null && r !== undefined);
  } catch (err) {
    // Never let a delivery problem bubble into the webhook response.
    console.error('[webhooks] dispatch failed:', err);
    return [];
  }
}

interface DeliveryResult {
  delivered: boolean;
  /** Google Sheets script reply, when there was one. */
  reply: unknown;
}

async function deliverOne(
  db: SupabaseClient,
  row: EndpointRow,
  event: WebhookEvent | 'test',
  payload: string,
  tsSeconds: number
): Promise<DeliveryResult> {
  // SSRF guard: refuse to POST to a host that resolves to a private /
  // loopback / link-local address. Counts as a failure so a
  // misconfigured internal URL surfaces and eventually auto-disables.
  if (!(await isDeliverableUrl(row.url))) {
    console.warn('[webhooks] refusing non-public delivery target for', row.id);
    await recordFailure(db, row);
    return { delivered: false, reply: null };
  }

  let secret: string;
  try {
    secret = decrypt(row.secret);
  } catch (err) {
    // A row whose secret can't be decrypted can never produce a valid
    // signature - count it as a failure so it eventually auto-disables.
    console.error('[webhooks] secret decrypt failed for', row.id, err);
    await recordFailure(db, row);
    return { delivered: false, reply: null };
  }

  try {
    const res = await fetch(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Legalright-Event': event,
        'X-Legalright-Webhook-Id': row.id,
        'X-Legalright-Signature': buildSignatureHeader(payload, secret, tsSeconds),
      },
      body: payload,
      // Do NOT follow redirects - a public URL could 3xx-bounce to an
      // internal address, bypassing the SSRF check above. A 3xx is a
      // misconfiguration; treat it as a failure.
      redirect: 'manual',
      signal: AbortSignal.timeout(
        isAppsScriptUrl(row.url) ? APPS_SCRIPT_TIMEOUT_MS : DELIVERY_TIMEOUT_MS
      ),
    });
    if (!isDelivered(row.url, res.status)) throw new Error(`endpoint responded ${res.status}`);
    const reply = isAppsScriptUrl(row.url) && res.status >= 300
      ? await readAppsScriptReply(res.headers.get('location'))
      : null;

    // Success: clear the failure streak.
    await db
      .from('webhook_endpoints')
      .update({ failure_count: 0, last_delivery_at: new Date().toISOString() })
      .eq('id', row.id);
    return { delivered: true, reply };
  } catch (err) {
    console.warn(
      `[webhooks] delivery to ${row.id} failed:`,
      err instanceof Error ? err.message : err
    );
    await recordFailure(db, row);
    return { delivered: false, reply: null };
  }
}

/**
 * Send one sample event to a single endpoint (the "Send test row"
 * button). Returns whether it was delivered.
 */
export async function deliverTestEvent(
  db: SupabaseClient,
  accountId: string,
  endpointId: string,
  data: unknown
): Promise<boolean> {
  const { data: row, error } = await db
    .from('webhook_endpoints')
    .select('id, url, secret')
    .eq('id', endpointId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error || !row) return false;
  const payload = JSON.stringify({
    id: randomUUID(),
    event: 'test',
    occurred_at: new Date().toISOString(),
    account_id: accountId,
    data,
  });
  const result = await deliverOne(db, row as EndpointRow, 'test', payload, Math.floor(Date.now() / 1000));
  return result.delivered;
}

async function recordFailure(db: SupabaseClient, row: EndpointRow): Promise<void> {
  // Atomic increment (+ auto-disable at the threshold) via a SQL
  // function - a read-modify-write here would lose increments when two
  // deliveries to the same endpoint run concurrently (e.g.
  // conversation.created + message.received for one inbound message),
  // so a dead endpoint might never reach the disable threshold.
  const { error } = await db.rpc('record_webhook_failure', {
    endpoint_id: row.id,
    max_failures: MAX_CONSECUTIVE_FAILURES,
  });
  if (error) {
    console.error('[webhooks] record_webhook_failure failed for', row.id, error);
  }
}
