import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requirePlatformAdmin: vi.fn(),
  deleteAccountCompletely: vi.fn(),
  account: { id: 'cust-1', name: 'Customer Co' } as { id: string; name: string } | null,
  myAccountId: 'mine-1',
}));

vi.mock('@/lib/auth/platform', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/platform')>('@/lib/auth/platform');
  return { ...actual, requirePlatformAdmin: h.requirePlatformAdmin };
});
vi.mock('@/lib/accounts/delete-account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/accounts/delete-account')>(
    '@/lib/accounts/delete-account',
  );
  return { ...actual, deleteAccountCompletely: h.deleteAccountCompletely };
});
vi.mock('@/lib/supabase/admin', () => ({
  supabaseServiceRole: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () =>
        table === 'accounts'
          ? { data: h.account, error: null }
          : { data: { account_id: h.myAccountId }, error: null };
      return chain;
    },
  }),
}));

import { DELETE } from './route';
import { NotPlatformAdminError } from '@/lib/auth/platform';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function del(body: unknown) {
  return DELETE(
    new Request('http://localhost/api/platform/accounts/cust-1', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: h.account?.id ?? 'x' }) },
  );
}

beforeEach(() => {
  __resetRateLimitForTests();
  h.account = { id: 'cust-1', name: 'Customer Co' };
  h.myAccountId = 'mine-1';
  h.requirePlatformAdmin.mockResolvedValue({ userId: 'op-1', email: 'service@lglright.com' });
  h.deleteAccountCompletely.mockResolvedValue({
    accountId: 'cust-1',
    accountName: 'Customer Co',
    deletedUsers: 1,
    deletedFiles: 3,
    warnings: [],
  });
});

describe('DELETE /api/platform/accounts/:id', () => {
  it('answers 404 to anyone who is not a platform operator', async () => {
    h.requirePlatformAdmin.mockRejectedValue(new NotPlatformAdminError());
    const res = await del({ confirmName: 'Customer Co' });
    expect(res.status).toBe(404);
    expect(h.deleteAccountCompletely).not.toHaveBeenCalled();
  });

  it("never deletes the operator's own account", async () => {
    h.myAccountId = 'cust-1';
    const res = await del({ confirmName: 'Customer Co' });
    expect(res.status).toBe(400);
    expect(h.deleteAccountCompletely).not.toHaveBeenCalled();
  });

  it('requires the exact company name', async () => {
    const res = await del({ confirmName: 'Customer' });
    expect(res.status).toBe(400);
    expect(h.deleteAccountCompletely).not.toHaveBeenCalled();
  });

  it('deletes a customer account when confirmed', async () => {
    const res = await del({ confirmName: 'customer co' });
    expect(res.status).toBe(200);
    expect(h.deleteAccountCompletely).toHaveBeenCalledWith(expect.anything(), 'cust-1');
  });
});
