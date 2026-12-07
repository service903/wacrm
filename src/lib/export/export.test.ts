import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { parseContactCsv } from '@/lib/contacts/parse-contact-csv';
import { buildContactsCsv } from './account-data';
import { csvCell, rowsToCsv, toCsv } from './csv';
import { crc32, createZip } from './zip';

describe('csv', () => {
  it('quotes, flattens new lines and guards formulas', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell('line1\nline2')).toBe('"line1 line2"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });

  it('starts with a byte order mark and uses CRLF', () => {
    expect(toCsv(['a'], [['1']])).toBe('﻿"a"\r\n"1"\r\n');
  });

  it('turns rows into columns in first-seen order, leaving out omitted keys', () => {
    const csv = rowsToCsv([{ id: 1, secret: 'x' }, { id: 2, note: 'n' }], ['secret']);
    expect(csv).toBe('﻿"id","note"\r\n"1",""\r\n"2","n"\r\n');
  });
});

describe('contacts export', () => {
  const csv = buildContactsCsv({
    contacts: [
      { id: 'c1', phone: '919847012345', name: 'Anil, Kumar', email: 'a@x.com', company: null, created_at: '2026-12-01T00:00:00Z' },
      { id: 'c2', phone: '971501234567', name: '=cmd', email: null, company: 'Zenith', created_at: '2026-12-02T00:00:00Z' },
    ],
    tags: [
      { id: 't1', name: 'VIP' },
      { id: 't2', name: 'Shopify customer' },
    ],
    contactTags: [
      { contact_id: 'c1', tag_id: 't2' },
      { contact_id: 'c1', tag_id: 't1' },
    ],
    fields: [{ id: 'f1', field_name: 'City' }],
    values: [{ contact_id: 'c2', custom_field_id: 'f1', value: 'Dubai' }],
  });

  it('has the import columns, contact id and custom fields', () => {
    const header = csv.replace('﻿', '').split('\r\n')[0];
    expect(header).toBe('"phone","name","email","company","tags","whatsapp_username","created_at","contact_id","City"');
    expect(csv).toContain('"Dubai"');
  });

  it('imports back through Contacts > Import', () => {
    const parsed = parseContactCsv(csv.replace('﻿', ''));
    expect(parsed.hasPhoneColumn).toBe(true);
    expect(parsed.rows).toEqual([
      { phone: '919847012345', name: 'Anil, Kumar', email: 'a@x.com', company: undefined, tagNames: ['Shopify customer', 'VIP'] },
      { phone: '971501234567', name: '=cmd', email: undefined, company: 'Zenith', tagNames: [] },
    ]);
  });
});

describe('zip', () => {
  it('computes the standard crc32', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('writes files that read back', () => {
    const zip = createZip([
      { name: 'a.csv', data: 'hello,world\r\n' },
      { name: 'ü.txt', data: 'नमस्ते' },
    ]);
    // End of central directory: 2 entries.
    const end = zip.length - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    expect(zip.readUInt16LE(end + 10)).toBe(2);
    // First local file: header, name, deflated data.
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const packed = zip.readUInt32LE(18);
    const nameLen = zip.readUInt16LE(26);
    expect(zip.subarray(30, 30 + nameLen).toString()).toBe('a.csv');
    const data = inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + packed)).toString();
    expect(data).toBe('hello,world\r\n');
  });
});

describe('streamBytes', () => {
  it('sends every byte in chunks', async () => {
    const { streamBytes } = await import('./zip');
    const bytes = new Uint8Array(1000).map((_, i) => i % 256);
    const body = await new Response(streamBytes(bytes, 300)).arrayBuffer();
    expect(new Uint8Array(body)).toEqual(bytes);
  });
});
