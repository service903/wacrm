/**
 * Hands the contacts ticked on the Contacts page to the New Broadcast
 * wizard. The ids go through sessionStorage, not the URL, because a
 * "Select all" pick can hold thousands of ids.
 */
const KEY = 'lrcrm:broadcast-contact-ids';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveBroadcastSelection(
  ids: readonly string[],
  storage: StorageLike | null = defaultStorage(),
): void {
  storage?.setItem(KEY, JSON.stringify([...new Set(ids)]));
}

/** Reads the saved ids once and clears them. Returns [] when none. */
export function takeBroadcastSelection(
  storage: StorageLike | null = defaultStorage(),
): string[] {
  if (!storage) return [];
  const raw = storage.getItem(KEY);
  storage.removeItem(KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : [];
  } catch {
    return [];
  }
}
