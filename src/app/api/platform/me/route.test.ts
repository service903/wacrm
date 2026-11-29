import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }));

vi.mock('@/lib/auth/platform', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/platform')>('@/lib/auth/platform');
  return { ...actual, requirePlatformAdmin: h.requirePlatformAdmin };
});

import { GET } from './route';
import { NotPlatformAdminError } from '@/lib/auth/platform';

describe('GET /api/platform/me', () => {
  it('reports true for a platform operator', async () => {
    h.requirePlatformAdmin.mockResolvedValue({ userId: 'u', email: 'service@lglright.com' });
    expect(await (await GET()).json()).toEqual({ isPlatformAdmin: true });
  });

  it('reports false for everyone else', async () => {
    h.requirePlatformAdmin.mockRejectedValue(new NotPlatformAdminError());
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ isPlatformAdmin: false });
  });
});
