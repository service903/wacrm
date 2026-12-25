/** Adds up the named count columns across rows. */
export function sumColumns(
  rows: Record<string, unknown>[],
  columns: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of columns) out[c] = rows.reduce((sum, row) => sum + (Number(row[c]) || 0), 0)
  return out
}

/** "40%", or a dash when nothing was sent. */
export function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-'
}
