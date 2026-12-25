// ============================================================
// Send later for broadcasts.
//
// The wizard saves the broadcast with status 'scheduled', its time and
// its recipients (with their template values frozen, as for any send).
// The five minute job picks it up here and sends it from the server
// with the same machinery as Resume. A large one goes out over several
// passes and stays 'sending' until no recipient is pending.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { isOptOutTagName } from '@/lib/broadcast-audience';
import { isFeatureEnabled } from '@/lib/features/features';
import { chunk, fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query';
import {
  BroadcastError,
  deliverBroadcast,
  finalizeBroadcastStatus,
} from '@/lib/whatsapp/broadcast-core';
import {
  claimBroadcastDelivery,
  planBroadcastResume,
  releaseBroadcastDelivery,
} from '@/lib/whatsapp/broadcast-resume';

/** Recipients sent between looks at the clock. */
const SLICE = 10;

interface DueBroadcast {
  id: string;
  account_id: string;
  status: 'scheduled' | 'sending';
}

/** Someone may have said stop between scheduling and sending. */
async function dropOptedOut(db: SupabaseClient, accountId: string, broadcastId: string) {
  const { data: tags, error } = await db.from('tags').select('id, name').eq('account_id', accountId);
  if (error) throw new Error(error.message);
  const tagIds = (tags ?? []).filter((t) => isOptOutTagName(t.name)).map((t) => t.id as string);
  if (tagIds.length === 0) return;

  const pending = await fetchAllPages<{ id: string; contact_id: string }>((from, to) =>
    db
      .from('broadcast_recipients')
      .select('id, contact_id')
      .eq('broadcast_id', broadcastId)
      .eq('status', 'pending')
      .order('id')
      .range(from, to),
  );
  const optedOut = new Set(
    (
      await fetchAllInChunks<{ contact_id: string }, string>(tagIds, (slice, from, to) =>
        db.from('contact_tags').select('contact_id').in('tag_id', slice).order('id').range(from, to),
      )
    ).map((row) => row.contact_id),
  );

  const drop = pending.filter((r) => optedOut.has(r.contact_id)).map((r) => r.id);
  for (const ids of chunk(drop)) {
    await db
      .from('broadcast_recipients')
      .update({ status: 'failed', error_message: 'Not sent: the contact has opted out' })
      .in('id', ids);
  }
}

async function failBroadcast(db: SupabaseClient, broadcastId: string, message: string) {
  await db
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: message })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending');
  await db.from('broadcasts').update({ status: 'failed' }).eq('id', broadcastId);
}

/**
 * Send scheduled broadcasts whose time has come, within `budgetMs`.
 * Returns how many messages were attempted.
 */
export async function runDueBroadcasts(db: SupabaseClient, budgetMs: number): Promise<number> {
  const started = Date.now();
  const { data, error } = await db
    .from('broadcasts')
    .select('id, account_id, status')
    .in('status', ['scheduled', 'sending'])
    // Only scheduled ones: an immediate send is driven by its own tab.
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true })
    .limit(20);
  if (error) throw new Error(error.message);

  let attempted = 0;
  for (const broadcast of (data ?? []) as DueBroadcast[]) {
    if (Date.now() - started >= budgetMs) break;
    if (!(await isFeatureEnabled(db, broadcast.account_id, 'broadcasts'))) continue;
    if (!(await claimBroadcastDelivery(db, broadcast.account_id, broadcast.id))) continue;

    try {
      if (broadcast.status === 'scheduled') {
        // Fails to match if the user cancelled or moved it just now.
        const { data: moved } = await db
          .from('broadcasts')
          .update({ status: 'sending' })
          .eq('id', broadcast.id)
          .eq('status', 'scheduled')
          .lte('scheduled_at', new Date().toISOString())
          .select('id');
        if (!moved || moved.length === 0) continue;
      }
      await dropOptedOut(db, broadcast.account_id, broadcast.id);

      const { plan } = await planBroadcastResume(db, broadcast.account_id, broadcast.id, 'pending');
      for (const planned of chunk(plan.planned, SLICE)) {
        if (Date.now() - started >= budgetMs) break;
        await deliverBroadcast(db, { ...plan, planned });
        attempted += planned.length;
      }
    } catch (err) {
      if (err instanceof BroadcastError && err.code === 'nothing_to_resume') {
        await finalizeBroadcastStatus(db, broadcast.id);
      } else if (err instanceof BroadcastError && err.code !== 'internal') {
        await failBroadcast(db, broadcast.id, err.message);
      } else {
        // A passing database error: the next pass tries again.
        console.error('[broadcasts] scheduled send failed:', broadcast.id, err);
      }
    } finally {
      await releaseBroadcastDelivery(db, broadcast.id);
    }
  }
  return attempted;
}
