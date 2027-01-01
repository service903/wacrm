// ============================================================
// A contact's address and GST details (migration 113), and how they
// become the "Bill to" part of a quotation or invoice.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { INDIA } from '@/lib/contacts/countries'
import { EXPORT_POS, isPlaceOfSupply, isValidGstin, stateName } from '@/lib/invoices/gst'

/** The columns as stored. All are missing before migration 113. */
export interface ContactAddressRow {
  company?: string | null
  address_line?: string | null
  city?: string | null
  state_code?: string | null
  postal_code?: string | null
  country?: string | null
  gstin?: string | null
}

/** The same details while they are being typed. */
export interface ContactAddressForm {
  addressLine: string
  city: string
  stateCode: string
  postalCode: string
  country: string
  gstin: string
}

export const EMPTY_ADDRESS: ContactAddressForm = {
  addressLine: '',
  city: '',
  stateCode: '',
  postalCode: '',
  country: '',
  gstin: '',
}

export function addressFormFrom(c: ContactAddressRow | null | undefined): ContactAddressForm {
  return {
    addressLine: c?.address_line ?? '',
    city: c?.city ?? '',
    stateCode: c?.state_code ?? '',
    postalCode: c?.postal_code ?? '',
    country: c?.country ?? '',
    gstin: c?.gstin ?? '',
  }
}

/**
 * Choosing a country. Any country but India is stored with the "outside
 * India" code, which is what quotations and export invoices read.
 */
export function withCountry(f: ContactAddressForm, country: string): ContactAddressForm {
  if (country !== INDIA) return { ...f, country, stateCode: EXPORT_POS }
  return { ...f, country: '', stateCode: f.stateCode === EXPORT_POS ? '' : f.stateCode }
}

export type AddressProblem = 'gstin' | 'pincode' | 'country'

/** What is wrong with the typed details, or null. */
export function addressProblem(f: ContactAddressForm): AddressProblem | null {
  if (f.stateCode === EXPORT_POS) return f.country.trim() ? null : 'country'
  if (f.gstin.trim() && !isValidGstin(f.gstin)) return 'gstin'
  if (f.postalCode.trim() && !/^[1-9][0-9]{2}\s?[0-9]{3}$/.test(f.postalCode.trim())) return 'pincode'
  return null
}

/**
 * Only the columns that changed, so saving a contact without touching
 * the address works even before migration 113 is run.
 */
export function addressChanges(before: ContactAddressRow | null | undefined, f: ContactAddressForm): Record<string, string | null> {
  const abroad = f.stateCode === EXPORT_POS
  const next: Record<string, string | null> = {
    address_line: f.addressLine.trim() || null,
    city: f.city.trim() || null,
    state_code: f.stateCode || null,
    postal_code: f.postalCode.trim() || null,
    // A customer outside India has a country and no GSTIN; in India the reverse.
    country: abroad ? f.country.trim() || null : null,
    gstin: abroad ? null : f.gstin.trim().toUpperCase() || null,
  }
  const old = (before ?? {}) as Record<string, string | null | undefined>
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== (old[k] || null)))
}

/** What a quotation or invoice needs. Empty strings where nothing is saved. */
export interface BillingDetails {
  address: string
  gstin: string
  placeOfSupply: string
  country: string
}

/** Null when the contact has no address or GST details saved. */
export function billingFromContact(c: ContactAddressRow | null | undefined, customerName = ''): BillingDetails | null {
  if (!c) return null
  const state = c.state_code && isPlaceOfSupply(c.state_code) ? c.state_code : ''
  const abroad = state === EXPORT_POS
  const gstin = !abroad && c.gstin && isValidGstin(c.gstin) ? c.gstin.trim().toUpperCase() : ''
  const line = c.address_line?.trim() ?? ''
  const city = c.city?.trim() ?? ''
  const pin = c.postal_code?.trim() ?? ''
  if (!line && !city && !pin && !state && !gstin) return null

  const company = c.company?.trim() ?? ''
  // An address saved in one piece may already name the state.
  const state_ = abroad ? '' : stateName(state)
  const named = !city && !pin && state_ !== '' && line.toLowerCase().includes(state_.toLowerCase())
  const place = [city, named ? '' : state_].filter(Boolean).join(', ')
  const address = [
    company && company.toLowerCase() !== customerName.trim().toLowerCase() ? company : '',
    line,
    [place, pin].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join('\n')
  return {
    address: address.slice(0, 400),
    gstin,
    // The GSTIN says which state the customer is registered in.
    placeOfSupply: gstin ? gstin.slice(0, 2) : state,
    country: abroad ? (c.country?.trim() ?? '') : '',
  }
}

/**
 * The contact as it should appear on a document: a person with no address
 * of their own gets the address and GSTIN of their company (migration 136).
 */
export async function withCompanyAddress<T extends ContactAddressRow & { company_id?: string | null }>(
  db: SupabaseClient,
  c: T,
): Promise<T> {
  if (!c.company_id || billingFromContact(c)) return c
  const { data } = await db
    .from('companies')
    .select('name, address_line, city, state_code, postal_code, country, gstin')
    .eq('id', c.company_id)
    .maybeSingle()
  if (!data) return c
  const { name, ...address } = data as ContactAddressRow & { name: string }
  return { ...c, ...address, company: name }
}

/** The contact columns for an address typed on a document in one piece. */
export function addressFromDocument(d: { address: string; gstin: string; placeOfSupply: string; country: string }): Record<string, string> {
  const abroad = d.placeOfSupply === EXPORT_POS
  const out: Record<string, string> = {}
  if (d.address.trim()) out.address_line = d.address.trim().slice(0, 200)
  if (d.placeOfSupply) out.state_code = d.placeOfSupply
  if (abroad && d.country.trim()) out.country = d.country.trim().slice(0, 60)
  if (!abroad && isValidGstin(d.gstin)) out.gstin = d.gstin.trim().toUpperCase()
  return out
}

/** A contact's billing details, for documents the CRM makes by itself. */
export async function loadContactBilling(
  db: SupabaseClient,
  accountId: string,
  contactId: string | null | undefined,
  customerName = '',
): Promise<BillingDetails | null> {
  if (!contactId) return null
  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error || !data) return null
  return billingFromContact(await withCompanyAddress(db, data as ContactAddressRow & { company_id?: string | null }), customerName)
}
