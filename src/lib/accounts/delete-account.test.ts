import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  AccountNotFoundError,
  confirmationMatches,
  deleteAccountCompletely,
  listFilesRecursive,
} from './delete-account';

type Entry = { name: string; id: string | null };

function fakeAdmin(opts: {
  account?: { id: string; name: string } | null;
  memberIds?: string[];
  files?: Record<string, Record<string, Entry[]>>; // bucket > folder > entries
  deleteUserError?: string;
}) {
  const calls: string[] = [];
  const removed: Record<string, string[]> = {};

  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = async () => ({ data: opts.account ?? null, error: null });
    chain.delete = () => ({
      eq: async () => {
        calls.push(`delete:${table}`);
        return { error: null };
      },
    });
    // profiles list > awaited directly after .eq()
    chain.then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data: (opts.memberIds ?? []).map((user_id) => ({ user_id })),
        error: null,
      });
    return chain;
  };

  const storage = {
    from: (bucket: string) => ({
      list: async (folder: string) => ({
        data: opts.files?.[bucket]?.[folder] ?? [],
        error: null,
      }),
      remove: async (paths: string[]) => {
        calls.push(`remove:${bucket}`);
        removed[bucket] = [...(removed[bucket] ?? []), ...paths];
        return { error: null };
      },
    }),
  };

  const auth = {
    admin: {
      deleteUser: vi.fn(async (id: string) => {
        calls.push(`deleteUser:${id}`);
        return { error: opts.deleteUserError ? { message: opts.deleteUserError } : null };
      }),
    },
  };

  return {
    admin: { from, storage, auth } as unknown as SupabaseClient,
    calls,
    removed,
  };
}

describe('listFilesRecursive', () => {
  it('follows sub-folders and returns full file paths', async () => {
    const tree: Record<string, Entry[]> = {
      'account-1': [
        { name: 'inbound', id: null },
        { name: 'logo.png', id: 'f1' },
      ],
      'account-1/inbound': [{ name: 'photo.jpg', id: 'f2' }],
    };
    const bucket = { list: async (folder: string) => ({ data: tree[folder] ?? [], error: null }) };
    const files = await listFilesRecursive(bucket as never, 'account-1');
    expect(files.sort()).toEqual(['account-1/inbound/photo.jpg', 'account-1/logo.png']);
  });
});

describe('deleteAccountCompletely', () => {
  it('removes files, then the account, then every member login', async () => {
    const { admin, calls, removed } = fakeAdmin({
      account: { id: 'acc-1', name: 'Test Customer' },
      memberIds: ['owner-1', 'agent-1'],
      files: {
        'chat-media': { 'account-acc-1': [{ name: 'a.jpg', id: 'x' }] },
        avatars: { 'owner-1': [{ name: 'avatar.png', id: 'y' }] },
      },
    });

    const result = await deleteAccountCompletely(admin, 'acc-1');

    expect(removed['chat-media']).toEqual(['account-acc-1/a.jpg']);
    expect(removed.avatars).toEqual(['owner-1/avatar.png']);
    const accountIdx = calls.indexOf('delete:accounts');
    expect(accountIdx).toBeGreaterThan(calls.indexOf('remove:chat-media'));
    // Owner's login only after the account row is gone (ON DELETE RESTRICT).
    expect(calls.indexOf('deleteUser:owner-1')).toBeGreaterThan(accountIdx);
    expect(result).toMatchObject({
      accountName: 'Test Customer',
      deletedUsers: 2,
      deletedFiles: 2,
      warnings: [],
    });
  });

  it('throws when the account does not exist', async () => {
    const { admin, calls } = fakeAdmin({ account: null });
    await expect(deleteAccountCompletely(admin, 'nope')).rejects.toBeInstanceOf(
      AccountNotFoundError,
    );
    expect(calls).not.toContain('delete:accounts');
  });

  it('reports logins it could not remove instead of failing', async () => {
    const { admin } = fakeAdmin({
      account: { id: 'acc-1', name: 'X' },
      memberIds: ['u1'],
      deleteUserError: 'boom',
    });
    const result = await deleteAccountCompletely(admin, 'acc-1');
    expect(result.deletedUsers).toBe(0);
    expect(result.warnings[0]).toContain('boom');
  });
});

describe('confirmationMatches', () => {
  it('accepts the name ignoring case and surrounding spaces', () => {
    expect(confirmationMatches('  test customer ', 'Test Customer')).toBe(true);
  });

  it('rejects anything else', () => {
    expect(confirmationMatches('Test', 'Test Customer')).toBe(false);
    expect(confirmationMatches('', 'Test Customer')).toBe(false);
    expect(confirmationMatches(undefined, 'Test Customer')).toBe(false);
  });
});
