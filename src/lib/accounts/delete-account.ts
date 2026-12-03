import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Permanently delete one customer account and everything that belongs to
 * it. Shared by the owner's "Delete company account" (Settings > Team
 * members) and the operator's /platform page.
 *
 * What goes, in this order:
 *   1. Uploaded files under `account-<id>/` in the chat-media bucket
 *      (inbound media copies, template header images, uploads) and each
 *      member's profile photo folder in the avatars bucket.
 *   2. The `accounts` row. Every table that holds account data references
 *      accounts(id) ON DELETE CASCADE (contacts, conversations > messages,
 *      broadcasts, automations, flows, deals, templates, AI config and
 *      knowledge, API keys, webhooks, WhatsApp config, profiles, …), so
 *      Postgres removes all of it in the same statement.
 *   3. The login (auth user) of every member. This must come after step 2:
 *      accounts.owner_user_id is ON DELETE RESTRICT, so the owner's login
 *      can't be removed while their account exists.
 *
 * Not covered: the customer's WhatsApp number stays registered with Meta -
 * the operator removes it in Meta Business Manager if needed.
 *
 * Must run with the service-role client. Never throws after the account
 * row is gone; later problems are returned as `warnings`.
 */

export const CHAT_MEDIA_BUCKET = 'chat-media';
export const CUSTOMER_FILES_BUCKET = 'customer-files';
export const AVATARS_BUCKET = 'avatars';
const REMOVE_BATCH = 100;
const LIST_PAGE = 1000;

export class AccountNotFoundError extends Error {
  constructor() {
    super('Account not found');
    this.name = 'AccountNotFoundError';
  }
}

export interface DeleteAccountResult {
  accountId: string;
  accountName: string;
  deletedUsers: number;
  deletedFiles: number;
  warnings: string[];
}

type StorageBucket = ReturnType<SupabaseClient['storage']['from']>;

/** Every file path below `prefix`, following sub-folders. */
export async function listFilesRecursive(
  bucket: Pick<StorageBucket, 'list'>,
  prefix: string,
): Promise<string[]> {
  const files: string[] = [];
  const folders = [prefix];
  while (folders.length > 0) {
    const folder = folders.pop()!;
    for (let offset = 0; ; offset += LIST_PAGE) {
      const { data, error } = await bucket.list(folder, {
        limit: LIST_PAGE,
        offset,
      });
      if (error) throw new Error(`list ${folder}: ${error.message}`);
      const entries = data ?? [];
      for (const entry of entries) {
        const path = `${folder}/${entry.name}`;
        // Supabase lists sub-folders as entries without an id.
        if (entry.id === null || entry.id === undefined) folders.push(path);
        else files.push(path);
      }
      if (entries.length < LIST_PAGE) break;
    }
  }
  return files;
}

async function removeFiles(
  bucket: Pick<StorageBucket, 'remove'>,
  paths: string[],
): Promise<number> {
  let removed = 0;
  for (let i = 0; i < paths.length; i += REMOVE_BATCH) {
    const batch = paths.slice(i, i + REMOVE_BATCH);
    const { error } = await bucket.remove(batch);
    if (error) throw new Error(error.message);
    removed += batch.length;
  }
  return removed;
}

export async function deleteAccountCompletely(
  admin: SupabaseClient,
  accountId: string,
): Promise<DeleteAccountResult> {
  const { data: account, error: accountErr } = await admin
    .from('accounts')
    .select('id, name')
    .eq('id', accountId)
    .maybeSingle();
  if (accountErr) throw new Error(`Could not load account: ${accountErr.message}`);
  if (!account) throw new AccountNotFoundError();

  const { data: members, error: membersErr } = await admin
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId);
  if (membersErr) throw new Error(`Could not load members: ${membersErr.message}`);
  const userIds = (members ?? [])
    .map((m) => m.user_id as string | null)
    .filter((id): id is string => Boolean(id));

  const warnings: string[] = [];
  let deletedFiles = 0;

  // 1. Files first - afterwards nothing points at them any more.
  const fileJobs: Array<{ bucket: string; prefix: string }> = [
    { bucket: CHAT_MEDIA_BUCKET, prefix: `account-${accountId}` },
    { bucket: CUSTOMER_FILES_BUCKET, prefix: `account-${accountId}` },
    ...userIds.map((id) => ({ bucket: AVATARS_BUCKET, prefix: id })),
  ];
  for (const job of fileJobs) {
    try {
      const bucket = admin.storage.from(job.bucket);
      const paths = await listFilesRecursive(bucket, job.prefix);
      deletedFiles += await removeFiles(bucket, paths);
    } catch (err) {
      warnings.push(
        `Files in ${job.bucket}/${job.prefix} could not all be removed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // 2. The account and - by cascade - all of its data.
  const { error: deleteErr } = await admin.from('accounts').delete().eq('id', accountId);
  if (deleteErr) throw new Error(`Could not delete account: ${deleteErr.message}`);

  // 3. Member logins.
  let deletedUsers = 0;
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) warnings.push(`Login ${userId} could not be removed: ${error.message}`);
    else deletedUsers++;
  }

  return {
    accountId,
    accountName: account.name as string,
    deletedUsers,
    deletedFiles,
    warnings,
  };
}

/**
 * The confirmation typed by the person deleting must match the account
 * name (ignoring surrounding spaces and letter case).
 */
export function confirmationMatches(typed: unknown, accountName: string): boolean {
  return (
    typeof typed === 'string' &&
    typed.trim().length > 0 &&
    typed.trim().toLowerCase() === accountName.trim().toLowerCase()
  );
}
