import { describe, expect, it } from 'vitest'

import { parseAddressLines } from './mailing-lists'

describe('parseAddressLines', () => {
  it('reads plain, "name, email" and "Name <email>" lines', () => {
    expect(parseAddressLines('ravi@x.com\nPriya Nair, priya@x.com\nAnil <anil@x.com>\n\nno address here')).toEqual([
      { email: 'ravi@x.com', name: '' },
      { email: 'priya@x.com', name: 'Priya Nair' },
      { email: 'anil@x.com', name: 'Anil' },
    ])
  })

  it('uses the header row of a CSV file', () => {
    expect(parseAddressLines('Name,Phone,Email\r\n"Ravi K",98470,ravi@x.com\r\nPriya,,priya@x.com')).toEqual([
      { email: 'ravi@x.com', name: 'Ravi K' },
      { email: 'priya@x.com', name: 'Priya' },
    ])
  })
})
