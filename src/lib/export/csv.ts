/**
 * CSV for data exports. Every cell is quoted (RFC 4180), new lines
 * inside a value become spaces so each record stays on one line (the
 * contacts import reads line by line), and the file starts with a byte
 * order mark so Excel opens Indian and Korean text correctly.
 *
 * A text cell that starts with = + - @ is prefixed with ' so a
 * spreadsheet never runs it as a formula (a customer could type one as
 * their name). Phone numbers are stored without "+", so they are not
 * touched, and the contacts import strips the ' again.
 */

export type CsvValue = string | number | boolean | null | undefined | Date | object;

export function csvText(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function csvCell(value: CsvValue): string {
  let text = csvText(value).replace(/\r\n|\r|\n/g, ' ');
  if (typeof value === 'string' && /^[=+\-@\t]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** CSV from database rows: one column per key, in first-seen order. */
export function rowsToCsv(rows: readonly Record<string, unknown>[], omit: readonly string[] = []): string {
  const skip = new Set(omit);
  const headers: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key) && !skip.has(key)) {
        seen.add(key);
        headers.push(key);
      }
    }
  }
  return toCsv(
    headers,
    rows.map((row) => headers.map((h) => row[h] as CsvValue)),
  );
}
