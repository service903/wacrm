import { describe, expect, it } from 'vitest'

import { companyRecipients, suggestCompanies, websiteHref } from './companies'

describe('companyRecipients', () => {
  it('lists every address once, the company first', () => {
    const list = companyRecipients({ name: 'Sunrise', email: 'Info@sunrise.in' }, [
      { name: 'Anita', email: 'anita@sunrise.in', job_position: 'MD' },
      { name: 'Copy', email: 'ANITA@sunrise.in ' },
      { name: 'Shared', email: 'info@sunrise.in' },
      { name: 'None', email: null },
      { name: 'Wrong', email: 'not an email' },
    ])
    expect(list).toEqual([
      { email: 'info@sunrise.in', name: 'Sunrise', role: '', isCompany: true },
      { email: 'anita@sunrise.in', name: 'Anita', role: 'MD', isCompany: false },
    ])
  })
})

describe('suggestCompanies', () => {
  it('groups spellings, keeps the common one, and finds a company already saved', () => {
    const c = (id: string, company: string | null) => ({ id, name: id, company })
    const list = suggestCompanies(
      [c('a', 'Sunrise Foods Pvt Ltd'), c('b', 'sunrise foods pvt. ltd.'), c('d', 'Sunrise Foods Pvt Ltd '), c('e', 'ACME'), c('f', ' '), c('g', null)],
      [{ id: 'x', name: 'Acme' }],
    )
    expect(list.map((s) => [s.name, s.companyId, s.contacts.length])).toEqual([
      ['Sunrise Foods Pvt Ltd', null, 3],
      ['Acme', 'x', 1],
    ])
  })
})

describe('websiteHref', () => {
  it('adds https and refuses anything that is not a web page', () => {
    expect(websiteHref('www.sunrise.in')).toBe('https://www.sunrise.in/')
    expect(websiteHref('javascript:alert(1)')).toBeNull()
    expect(websiteHref('')).toBeNull()
  })
})
