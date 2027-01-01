import { describe, expect, it } from 'vitest'

import { addressChanges, addressFormFrom, addressFromDocument, addressProblem, billingFromContact, EMPTY_ADDRESS, loadContactBilling, withCompanyAddress, withCountry } from './address'

const GSTIN = '29ABCDE1234F1ZW'
const saved = { company: 'Acme Traders', address_line: '12 MG Road', city: 'Kochi', state_code: '32', postal_code: '682016' }

describe('billingFromContact', () => {
  it('builds the bill to block', () => {
    expect(billingFromContact(saved, 'Tino Jose')).toEqual({
      address: 'Acme Traders\n12 MG Road\nKochi, Kerala 682016',
      gstin: '',
      placeOfSupply: '32',
      country: '',
    })
  })
  it('does not repeat the company when it is the customer name', () => {
    expect(billingFromContact(saved, 'acme traders')?.address).toBe('12 MG Road\nKochi, Kerala 682016')
  })
  it('gives nothing for a contact without address or GST details', () => {
    expect(billingFromContact({ company: 'Acme Traders' })).toBeNull()
    expect(billingFromContact(null)).toBeNull()
  })
  it('takes the state from the GSTIN, and ignores a bad one', () => {
    expect(billingFromContact({ ...saved, gstin: GSTIN })?.placeOfSupply).toBe('29')
    expect(billingFromContact({ ...saved, gstin: 'NOTAGSTIN' })?.gstin).toBe('')
  })
  it('keeps the country and drops the GSTIN outside India', () => {
    const b = billingFromContact({ address_line: 'Al Quoz 3', city: 'Dubai', state_code: '96', country: 'United Arab Emirates', gstin: GSTIN })
    expect(b).toEqual({ address: 'Al Quoz 3\nDubai', gstin: '', placeOfSupply: '96', country: 'United Arab Emirates' })
  })
})

describe('the form', () => {
  it('sends nothing when the address was not touched', () => {
    expect(addressChanges(saved, addressFormFrom(saved))).toEqual({})
    expect(addressChanges(null, EMPTY_ADDRESS)).toEqual({})
  })
  it('sends only what changed, and clears with null', () => {
    expect(addressChanges(saved, { ...addressFormFrom(saved), city: '', addressLine: ' 14 MG Road ' })).toEqual({
      address_line: '14 MG Road',
      city: null,
    })
  })
  it('checks GSTIN, PIN code and country', () => {
    expect(addressProblem(EMPTY_ADDRESS)).toBeNull()
    expect(addressProblem({ ...EMPTY_ADDRESS, gstin: 'X' })).toBe('gstin')
    expect(addressProblem({ ...EMPTY_ADDRESS, postalCode: '1234' })).toBe('pincode')
    expect(addressProblem({ ...EMPTY_ADDRESS, postalCode: '682 016' })).toBeNull()
    expect(addressProblem({ ...EMPTY_ADDRESS, stateCode: '96' })).toBe('country')
    expect(addressProblem({ ...EMPTY_ADDRESS, stateCode: '96', country: 'Oman', postalCode: '112' })).toBeNull()
  })
})

describe('withCompanyAddress', () => {
  const company = { name: 'Sunrise Foods', address_line: '12 MG Road', city: 'Kochi', state_code: '29', postal_code: '682016', country: null, gstin: GSTIN }
  const db = (data: unknown) => {
    const q: Record<string, unknown> = {}
    for (const k of ['from', 'select', 'eq']) q[k] = () => q
    q.maybeSingle = async () => ({ data, error: null })
    return q as never
  }
  it("uses the company's address and GSTIN when the person has none", async () => {
    const c = await withCompanyAddress(db(company), { company: 'Sunrise Foods', company_id: 'c1' })
    expect(billingFromContact(c, 'Anita Thomas')).toMatchObject({ gstin: GSTIN, placeOfSupply: '29' })
    expect(billingFromContact(c, 'Anita Thomas')?.address).toMatch(/^Sunrise Foods\n12 MG Road/)
  })
  it("keeps the person's own address", async () => {
    const own = { ...saved, company_id: 'c1' }
    expect(await withCompanyAddress(db(company), own)).toBe(own)
  })
  it('changes nothing without a company', async () => {
    const c = { company: 'Typed only' }
    expect(await withCompanyAddress(db(company), c)).toBe(c)
  })
})

describe('withCountry', () => {
  it('saves a country outside India with its code, and drops the GSTIN', () => {
    const f = withCountry({ ...addressFormFrom({ ...saved, gstin: GSTIN }), city: 'Perth WA', postalCode: '6000' }, 'Australia')
    expect(addressProblem(f)).toBeNull()
    const row = { ...saved, gstin: GSTIN, ...addressChanges({ ...saved, gstin: GSTIN }, f) }
    expect(row).toMatchObject({ state_code: '96', country: 'Australia', gstin: null })
    expect(billingFromContact(row, 'Acme Traders')).toEqual({
      address: '12 MG Road\nPerth WA 6000', gstin: '', placeOfSupply: '96', country: 'Australia',
    })
  })
  it('goes back to India without leaving anything behind', () => {
    expect(addressChanges(null, withCountry(withCountry(EMPTY_ADDRESS, 'Oman'), 'India'))).toEqual({})
    expect(withCountry({ ...EMPTY_ADDRESS, stateCode: '32' }, 'India').stateCode).toBe('32')
  })
  it('leaves a country typed by hand before as it was', () => {
    const old = { ...saved, state_code: '96', country: 'UAE' }
    expect(addressChanges(old, addressFormFrom(old))).toEqual({})
  })
})

describe('loadContactBilling', () => {
  const db = (result: unknown) => {
    const q: Record<string, unknown> = {}
    for (const k of ['from', 'select', 'eq']) q[k] = () => q
    q.maybeSingle = async () => result
    return q as never
  }
  it('is empty before the migration instead of failing', async () => {
    expect(await loadContactBilling(db({ data: null, error: { message: 'column does not exist' } }), 'a', 'c')).toBeNull()
  })
  it('reads the contact', async () => {
    expect((await loadContactBilling(db({ data: saved, error: null }), 'a', 'c'))?.placeOfSupply).toBe('32')
  })
})

describe('an address typed on a document', () => {
  it('comes back the same when saved to the contact', () => {
    const typed = { address: '12 MG Road\nKochi, Kerala 682016', gstin: '', placeOfSupply: '32', country: '' }
    const row = addressFromDocument(typed)
    expect(row).toEqual({ address_line: typed.address, state_code: '32' })
    expect(billingFromContact(row)).toEqual(typed)
  })
  it('keeps a good GSTIN, and only the country outside India', () => {
    expect(addressFromDocument({ address: '', gstin: GSTIN, placeOfSupply: '29', country: '' })).toEqual({ state_code: '29', gstin: GSTIN })
    expect(addressFromDocument({ address: 'Al Quoz', gstin: GSTIN, placeOfSupply: '96', country: 'UAE' })).toEqual({
      address_line: 'Al Quoz',
      state_code: '96',
      country: 'UAE',
    })
  })
})
