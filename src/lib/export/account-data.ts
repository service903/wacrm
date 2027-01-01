import type { SupabaseClient } from '@supabase/supabase-js';

import { fetchPagesUpTo } from '@/lib/supabase/paged-query';
import { rowsToCsv, toCsv, type CsvValue } from '@/lib/export/csv';
import type { ZipEntry } from '@/lib/export/zip';

/**
 * Data exports for one business account.
 *
 *   contactsCsv      - contacts with their tags and custom fields, in
 *                      the layout Contacts > Import reads, so an export
 *                      can be imported again.
 *   accountExportZip - "Export all data": contacts.csv plus one CSV per
 *                      kind of record (chats, messages, deals, invoices,
 *                      quotations, payments, forms...) and a README.
 *
 * Reads go through the signed-in user's client, so row level security
 * limits every query to their own account; tables that carry
 * account_id are also filtered on it.
 */

/** Rows per table; a business this size should export in pieces. */
export const MAX_ROWS_PER_TABLE = 200_000;

interface ContactRow {
  id: string;
  phone: string | null;
  name: string | null;
  email: string | null;
  company: string | null;
  wa_username?: string | null;
  created_at: string;
}

export interface ContactsCsvInput {
  contacts: ContactRow[];
  tags: { id: string; name: string }[];
  contactTags: { contact_id: string; tag_id: string }[];
  fields: { id: string; field_name: string }[];
  values: { contact_id: string; custom_field_id: string; value: string | null }[];
}

export function buildContactsCsv(input: ContactsCsvInput): string {
  const tagName = new Map(input.tags.map((t) => [t.id, t.name]));
  const tagsByContact = new Map<string, string[]>();
  for (const ct of input.contactTags) {
    const name = tagName.get(ct.tag_id);
    if (!name) continue;
    const list = tagsByContact.get(ct.contact_id) ?? [];
    list.push(name);
    tagsByContact.set(ct.contact_id, list);
  }
  const valuesByContact = new Map<string, Map<string, string>>();
  for (const v of input.values) {
    const map = valuesByContact.get(v.contact_id) ?? new Map<string, string>();
    map.set(v.custom_field_id, v.value ?? '');
    valuesByContact.set(v.contact_id, map);
  }
  const fields = [...input.fields].sort((a, b) => a.field_name.localeCompare(b.field_name));

  const headers = [
    'phone',
    'name',
    'email',
    'company',
    'tags',
    'whatsapp_username',
    'created_at',
    'contact_id',
    ...fields.map((f) => f.field_name),
  ];
  const rows: CsvValue[][] = input.contacts.map((c) => {
    const custom = valuesByContact.get(c.id);
    return [
      c.phone ?? '',
      c.name ?? '',
      c.email ?? '',
      c.company ?? '',
      // The import splits tags on "," or ";" - use ";" so a tag cell
      // never needs a comma.
      (tagsByContact.get(c.id) ?? []).sort((a, b) => a.localeCompare(b)).join('; '),
      c.wa_username ?? '',
      c.created_at,
      c.id,
      ...fields.map((f) => custom?.get(f.id) ?? ''),
    ];
  });
  return toCsv(headers, rows);
}

async function readAll<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  accountId: string | null,
  order = 'id',
): Promise<{ rows: T[]; capped: boolean }> {
  const rows = await fetchPagesUpTo<T>((from, to) => {
    let q = db.from(table).select(columns);
    if (accountId) q = q.eq('account_id', accountId);
    return q.order(order).range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
  }, MAX_ROWS_PER_TABLE);
  return { rows, capped: rows.length >= MAX_ROWS_PER_TABLE };
}

export async function contactsCsv(db: SupabaseClient, accountId: string): Promise<{ csv: string; count: number }> {
  const [contacts, tags, fields] = await Promise.all([
    readAll<ContactRow>(db, 'contacts', 'id, phone, name, email, company, wa_username, created_at', accountId, 'created_at'),
    readAll<{ id: string; name: string }>(db, 'tags', 'id, name', accountId),
    readAll<{ id: string; field_name: string }>(db, 'custom_fields', 'id, field_name', accountId),
  ]);
  // contact_tags and contact_custom_values have no account_id; row
  // level security limits them to the account's contacts.
  const [contactTags, values] = await Promise.all([
    readAll<{ contact_id: string; tag_id: string }>(db, 'contact_tags', 'contact_id, tag_id', null),
    readAll<{ contact_id: string; custom_field_id: string; value: string | null }>(
      db,
      'contact_custom_values',
      'contact_id, custom_field_id, value',
      null,
    ),
  ]);
  const ids = new Set(contacts.rows.map((c) => c.id));
  return {
    csv: buildContactsCsv({
      contacts: contacts.rows,
      tags: tags.rows,
      contactTags: contactTags.rows.filter((r) => ids.has(r.contact_id)),
      fields: fields.rows,
      values: values.rows.filter((r) => ids.has(r.contact_id)),
    }),
    count: contacts.rows.length,
  };
}

/**
 * The tables in "Export all data". `scoped`: the table has account_id.
 * `omit`: columns left out (internal ids for other systems, secrets).
 */
export const EXPORT_TABLES: { file: string; table: string; scoped: boolean; omit?: string[]; about: string }[] = [
  { file: 'tags.csv', table: 'tags', scoped: true, about: 'Contact tags' },
  { file: 'companies.csv', table: 'companies', scoped: true, about: 'Companies; contacts belong to them by company name' },
  { file: 'contact_notes.csv', table: 'contact_notes', scoped: true, about: 'Notes written on contacts' },
  { file: 'conversations.csv', table: 'conversations', scoped: true, about: 'WhatsApp chats, one row per chat' },
  { file: 'messages.csv', table: 'messages', scoped: false, about: 'Every message, linked to its chat by conversation_id' },
  { file: 'pipelines.csv', table: 'pipelines', scoped: true, about: 'Sales pipelines' },
  { file: 'pipeline_stages.csv', table: 'pipeline_stages', scoped: false, about: 'Pipeline stages' },
  { file: 'deals.csv', table: 'deals', scoped: true, about: 'Deals' },
  { file: 'quotations.csv', table: 'quotations', scoped: true, about: 'Quotations' },
  { file: 'invoices.csv', table: 'invoices', scoped: true, omit: ['pay_token'], about: 'GST invoices' },
  { file: 'expenses.csv', table: 'expenses', scoped: true, omit: ['receipt_path'], about: 'Money spent and staff claims' },
  { file: 'payments.csv', table: 'payments', scoped: true, about: 'WhatsApp payment requests and their status' },
  { file: 'catalog_items.csv', table: 'catalog_items', scoped: true, about: 'Catalog products and services' },
  { file: 'forms.csv', table: 'crm_forms', scoped: true, about: 'Forms built in the CRM' },
  { file: 'form_responses.csv', table: 'form_responses', scoped: true, about: 'Answers customers sent to forms' },
  { file: 'calls.csv', table: 'calls', scoped: true, about: 'WhatsApp call log' },
  { file: 'broadcasts.csv', table: 'broadcasts', scoped: true, about: 'Broadcasts and their totals' },
  { file: 'message_templates.csv', table: 'message_templates', scoped: true, about: 'WhatsApp templates' },
  { file: 'facebook_leads.csv', table: 'facebook_leads', scoped: true, about: 'Facebook Lead Ads leads' },
  { file: 'ad_referrals.csv', table: 'ad_referrals', scoped: true, about: 'Chats that came from ads' },
  { file: 'store_events.csv', table: 'store_events', scoped: true, about: 'Online store order messages' },
];

export async function accountExportFiles(
  db: SupabaseClient,
  accountId: string,
  accountName: string,
  now = new Date(),
): Promise<ZipEntry[]> {
  const files: ZipEntry[] = [];
  const notes: string[] = [];

  const contacts = await contactsCsv(db, accountId);
  files.push({ name: 'contacts.csv', data: contacts.csv });
  notes.push(`contacts.csv - Contacts with tags and custom fields (${contacts.count} rows). Can be imported again in Contacts > Import.`);

  for (const t of EXPORT_TABLES) {
    try {
      const { rows, capped } = await readAll<Record<string, unknown>>(db, t.table, '*', t.scoped ? accountId : null);
      files.push({ name: t.file, data: rowsToCsv(rows, t.omit) });
      notes.push(
        `${t.file} - ${t.about} (${rows.length} rows)` +
          (capped ? `. Only the first ${MAX_ROWS_PER_TABLE} rows; ask for a full copy.` : ''),
      );
    } catch {
      // A table from a migration that has not been run yet.
      notes.push(`${t.file} - ${t.about}: not available`);
    }
  }

  const readme = [
    `Data export for ${accountName}`,
    `Made ${now.toISOString()} (UTC)`,
    '',
    'Each file opens in Excel, Numbers or Google Sheets.',
    'Rows link to each other by id: for example messages.conversation_id is conversations.id,',
    'and conversations.contact_id is contact_id in contacts.csv.',
    'Money in invoices, quotations, payments and the catalog is in paise (divide by 100 for rupees).',
    'Deal values are in the deal\'s own currency, as typed.',
    'Times are in UTC.',
    '',
    ...notes,
    '',
  ].join('\r\n');
  files.unshift({ name: 'README.txt', data: readme });
  return files;
}
