// Video meeting links on appointments. Safe for the browser.

export const isMeetLink = (v: string) => v.length <= 500 && /^https:\/\/\S+$/i.test(v)

/** People paste "meet.google.com/abc-defg-hij" without the https:// */
export function cleanMeetLink(raw: string): string {
  const v = raw.trim()
  return v && !/^[a-z][a-z0-9+.-]*:/i.test(v) ? `https://${v}` : v
}

/** The same room, however the link was pasted. */
export function sameRoom(a: string, b: string): boolean {
  const key = (raw: string) => {
    try {
      const u = new URL(cleanMeetLink(raw))
      // Google Meet adds ?authuser= and the like; elsewhere the query can be the room.
      const query = u.hostname === 'meet.google.com' ? '' : u.search
      return `${u.hostname}${u.pathname.replace(/\/+$/, '')}${query}`
    } catch {
      return ''
    }
  }
  const x = key(a)
  return x !== '' && x === key(b)
}

export interface LinkUse {
  id: string
  title: string
  starts_at: string
  ends_at: string
  meet_link: string
  status: string
}

/** Another booked appointment that uses the same room at the same time. */
export function findLinkClash<T extends LinkUse>(
  list: T[],
  mine: { id: string | null; link: string; start: number; end: number },
): T | null {
  return (
    list.find(
      (a) =>
        a.id !== mine.id &&
        a.status === 'booked' &&
        Date.parse(a.starts_at) < mine.end &&
        Date.parse(a.ends_at) > mine.start &&
        sameRoom(a.meet_link, mine.link),
    ) ?? null
  )
}

/** Join is offered until the meeting is over. */
export const canJoin = (a: { meet_link: string; status: string; ends_at: string }, now = Date.now()) =>
  isMeetLink(a.meet_link) && a.status === 'booked' && Date.parse(a.ends_at) > now
