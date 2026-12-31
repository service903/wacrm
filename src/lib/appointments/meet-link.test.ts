import { describe, expect, it } from 'vitest'

import { canJoin, cleanMeetLink, findLinkClash, isMeetLink, sameRoom } from './meet-link'

const room = 'https://meet.google.com/abc-defg-hij'
const at = (h: string) => `2027-01-05T${h}:00.000Z`
const other = { id: 'a', title: 'Demo', starts_at: at('10:00'), ends_at: at('10:30'), meet_link: room, status: 'booked' }
const mine = (from: string, to: string, id: string | null = null, link = room) => ({ id, link, start: Date.parse(at(from)), end: Date.parse(at(to)) })

describe('meeting links', () => {
  it('adds https and refuses other schemes', () => {
    expect(cleanMeetLink(' meet.google.com/abc-defg-hij ')).toBe(room)
    expect(cleanMeetLink('')).toBe('')
    expect(isMeetLink(cleanMeetLink('javascript:alert(1)'))).toBe(false)
    expect(isMeetLink(cleanMeetLink('http://x.com/a'))).toBe(false)
  })

  it('knows the same room when pasted differently', () => {
    expect(sameRoom(room, 'meet.google.com/abc-defg-hij/?authuser=1')).toBe(true)
    expect(sameRoom('https://zoom.us/j?id=1', 'https://zoom.us/j?id=2')).toBe(false)
    expect(sameRoom('', '')).toBe(false)
  })

  it('finds a clash only for an overlapping, booked, other appointment', () => {
    expect(findLinkClash([other], mine('10:15', '10:45'))).toBe(other)
    expect(findLinkClash([other], mine('10:30', '11:00'))).toBeNull()
    expect(findLinkClash([other], mine('10:15', '10:45', 'a'))).toBeNull()
    expect(findLinkClash([{ ...other, status: 'cancelled' }], mine('10:15', '10:45'))).toBeNull()
    expect(findLinkClash([other], mine('10:15', '10:45', null, 'https://meet.google.com/zzz-zzzz-zzz'))).toBeNull()
  })

  it('offers Join until the meeting ends', () => {
    expect(canJoin(other, Date.parse(at('10:29')))).toBe(true)
    expect(canJoin(other, Date.parse(at('10:31')))).toBe(false)
    expect(canJoin({ ...other, meet_link: '' }, 0)).toBe(false)
    expect(canJoin({ ...other, status: 'cancelled' }, 0)).toBe(false)
  })
})
