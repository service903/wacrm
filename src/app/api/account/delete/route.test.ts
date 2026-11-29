import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  deleteAccountCompletely: vi.fn(),
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account');
  return { ...actual, requireRole: h.requireRole };
});
vi.mock('@/lib/accounts/delete-account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/accounts/delete-account')>(
    '@/lib/accounts/delete-account',
  );
  return { ...actual, deleteAccountCompletely: h.deleteAccountCompletely };
});
vi.mock('@/lib/supabase/admin', () => ({ supabaseServiceRole: () => ({}) }));

import { POST } from './route';
import { ForbiddenError } from '@/lib/auth/account';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const OWNER = {
  userId: 'owner-1',
  accountId: 'acc-1',
  role: 'owner',
  account: { id: 'acc-1', name: 'Test Customer' },
};

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/account/delete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.requireRole.mockResolvedValue(OWNER);
  h.deleteAccountCompletely.mockResolvedValue({
    accountId: 'acc-1',
    accountName: 'Test Customer',
    deletedUsers: 2,
    deletedFiles: 0,
    warnings: [],
  });
});

describe('POST /api/account/delete', () => {
  it('only lets the owner delete', async () => {
    h.requireRole.mockRejectedValue(new ForbiddenError());
    const res = await post({ confirmName: 'Test Customer' });
    expect(res.status).toBe(403);
    expect(h.requireRole).toHaveBeenCalledWith('owner');
    expect(h.deleteAccountCompletely).not.toHaveBeenCalled();
  });

  it('refuses when the typed name does not match', async () => {
    const res = await post({ confirmName: 'Test' });
    expect(res.status).toBe(400);
    expect(h.deleteAccountCompletely).not.toHaveBeenCalled();
  });

  it("deletes the caller's own account when the name matches", async () => {
    const res = await post({ confirmName: 'test customer' });
    expect(res.status).toBe(200);
    expect(h.deleteAccountCompletely).toHaveBeenCalledWith(expect.anything(), 'acc-1');
    expect(await res.json()).toMatchObject({ success: true, deletedUsers: 2 });
  });
});
