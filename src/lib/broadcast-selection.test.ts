import { describe, expect, it } from 'vitest';
import { saveBroadcastSelection, takeBroadcastSelection } from './broadcast-selection';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('broadcast selection handoff', () => {
  it('passes the ticked ids once, without duplicates', () => {
    const s = memoryStorage();
    saveBroadcastSelection(['a', 'b', 'a'], s);
    expect(takeBroadcastSelection(s)).toEqual(['a', 'b']);
    expect(takeBroadcastSelection(s)).toEqual([]);
  });

  it('ignores missing or broken data', () => {
    const s = memoryStorage();
    expect(takeBroadcastSelection(s)).toEqual([]);
    s.setItem('lrcrm:broadcast-contact-ids', 'not json');
    expect(takeBroadcastSelection(s)).toEqual([]);
    expect(takeBroadcastSelection(null)).toEqual([]);
  });
});
