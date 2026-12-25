import { describe, expect, it } from 'vitest'

import { tableBoxHeight } from './fit-wide-tables'

describe('wide table box', () => {
  it('ends inside the window', () => {
    expect(tableBoxHeight(800, 280)).toBe(508)
  })
  it('takes the whole window when little room is left below', () => {
    expect(tableBoxHeight(600, 420)).toBe(588)
  })
  it('never gets too short to use', () => {
    expect(tableBoxHeight(250, 100)).toBe(320)
  })
})
