import { describe, expect, it } from 'vitest'

import { optOutIntent } from './opt-out'

describe('optOutIntent', () => {
  it('reads STOP and START as whole messages', () => {
    expect(optOutIntent('STOP')).toBe('stop')
    expect(optOutIntent(' Unsubscribe. ')).toBe('stop')
    expect(optOutIntent('Start')).toBe('start')
  })

  it('leaves ordinary sentences alone', () => {
    expect(optOutIntent('please stop by at 5')).toBeNull()
    expect(optOutIntent('when do we start?')).toBeNull()
    expect(optOutIntent('')).toBeNull()
  })
})
