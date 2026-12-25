import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const core = vi.hoisted(() => ({ deliver: vi.fn(), finalize: vi.fn() }));
const resume = vi.hoisted(() => ({ claim: vi.fn(), plan: vi.fn(), release: vi.fn() }));

vi.mock('@/lib/features/features', () => ({ isFeatureEnabled: async () => true }));
vi.mock('@/lib/whatsapp/broadcast-core', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/broadcast-core')>()),
  deliverBroadcast: core.deliver,
  finalizeBroadcastStatus: core.finalize,
}));
vi.mock('@/lib/whatsapp/broadcast-resume', () => ({
  claimBroadcastDelivery: resume.claim,
  planBroadcastResume: resume.plan,
  releaseBroadcastDelivery: resume.release,
}));

import { runDueBroadcasts } from './broadcast-scheduled';

/** Every query chains; `answer` decides what each table returns. */
function fakeDb(answer: (table: string, calls: string[]) => unknown[]) {
  return {
    from(table: string) {
      const calls: string[] = [];
      const query: Record<string, unknown> = {
        then: (done: (v: unknown) => unknown) =>
          done({ data: answer(table, calls), error: null }),
      };
      for (const name of ['select', 'update', 'eq', 'in', 'not', 'lte', 'order', 'limit', 'range']) {
        query[name] = () => {
          calls.push(name);
          return query;
        };
      }
      return query;
    },
  } as unknown as SupabaseClient;
}

const due = { id: 'b1', account_id: 'a1', status: 'scheduled' };

/** `stillScheduled` is what the move to 'sending' matches. */
const db = (stillScheduled: boolean) =>
  fakeDb((table, calls) => {
    if (table !== 'broadcasts') return [];
    if (calls.includes('update')) return stillScheduled ? [{ id: 'b1' }] : [];
    return [due];
  });

beforeEach(() => {
  vi.clearAllMocks();
  resume.claim.mockResolvedValue(true);
  resume.plan.mockResolvedValue({
    plan: { broadcastId: 'b1', planned: Array.from({ length: 25 }, (_, i) => ({ i })) },
  });
});

describe('runDueBroadcasts', () => {
  it('sends everyone once, in slices, and releases the lock', async () => {
    expect(await runDueBroadcasts(db(true), 10_000)).toBe(25);
    expect(core.deliver.mock.calls.map((c) => c[1].planned.length)).toEqual([10, 10, 5]);
    expect(resume.release).toHaveBeenCalledOnce();
  });

  it('sends nothing when it was cancelled or moved just before', async () => {
    expect(await runDueBroadcasts(db(false), 10_000)).toBe(0);
    expect(core.deliver).not.toHaveBeenCalled();
    expect(resume.release).toHaveBeenCalledOnce();
  });

  it('sends nothing while another run holds it', async () => {
    resume.claim.mockResolvedValue(false);
    expect(await runDueBroadcasts(db(true), 10_000)).toBe(0);
    expect(core.deliver).not.toHaveBeenCalled();
  });
});
