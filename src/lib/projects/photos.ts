/** Site photos must be this account's own uploads in chat-media. */
export function parsePhotos(raw: unknown, accountId: string): { urls: string[] } | { error: string } {
  const list = Array.isArray(raw) ? raw : []
  if (list.length > 6) return { error: 'Send at most 6 photos with one update.' }
  const urls: string[] = []
  for (const u of list) {
    if (typeof u !== 'string' || u.length > 1000) return { error: 'A photo link is not valid.' }
    let ok = false
    try {
      const url = new URL(u)
      ok = url.protocol === 'https:' && url.pathname.includes(`/chat-media/account-${accountId}/`)
    } catch {
      ok = false
    }
    if (!ok) return { error: 'A photo link is not valid.' }
    urls.push(u)
  }
  return { urls }
}
