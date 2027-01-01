// ============================================================
// Companies and the people who work there (migration 136).
// ============================================================

import { isValidEmail } from '@/lib/email/address'

export interface Company {
  id: string
  account_id: string
  name: string
  email: string | null
  phone: string | null
  website: string | null
  address_line: string | null
  city: string | null
  state_code: string | null
  postal_code: string | null
  country: string | null
  gstin: string | null
  notes: string | null
}

export interface EmailRecipient {
  email: string
  /** The person, or the company itself. */
  name: string
  /** Job position, or empty. */
  role: string
  isCompany: boolean
}

/** Every address saved for a company, each once: the company's own first. */
export function companyRecipients(
  company: { name: string; email: string | null },
  people: { name?: string | null; email?: string | null; job_position?: string | null }[],
): EmailRecipient[] {
  const out = new Map<string, EmailRecipient>()
  const add = (raw: string | null | undefined, rest: Omit<EmailRecipient, 'email'>) => {
    const email = (raw ?? '').trim().toLowerCase()
    if (email && isValidEmail(email) && !out.has(email)) out.set(email, { email, ...rest })
  }
  add(company.email, { name: company.name, role: '', isCompany: true })
  for (const p of people) add(p.email, { name: p.name?.trim() ?? '', role: p.job_position?.trim() ?? '', isCompany: false })
  return [...out.values()]
}

/** "Sunrise Foods Pvt. Ltd" and "sunrise foods pvt ltd" are the same company. */
export function companyKey(name: string | null | undefined): string {
  return (name ?? '').toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim()
}

export interface CompanySuggestion {
  name: string
  /** Set when a company with this name already exists. */
  companyId: string | null
  contacts: { id: string; name: string | null }[]
}

/** Companies to make from names typed on contacts that belong to none yet. */
export function suggestCompanies(
  contacts: { id: string; name: string | null; company: string | null }[],
  companies: { id: string; name: string }[],
): CompanySuggestion[] {
  const existing = new Map(companies.map((c) => [companyKey(c.name), c]))
  type Group = { spellings: Map<string, number>; contacts: CompanySuggestion['contacts'] }
  const groups = new Map<string, Group>()
  for (const c of contacts) {
    const key = companyKey(c.company)
    if (!key) continue
    const g: Group = groups.get(key) ?? { spellings: new Map(), contacts: [] }
    const typed = c.company!.trim()
    g.spellings.set(typed, (g.spellings.get(typed) ?? 0) + 1)
    g.contacts.push({ id: c.id, name: c.name })
    groups.set(key, g)
  }
  return [...groups.entries()]
    .map(([key, g]) => {
      const match = existing.get(key)
      const common = [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0]
      return { name: match?.name ?? common.slice(0, 200), companyId: match?.id ?? null, contacts: g.contacts }
    })
    .sort((a, b) => b.contacts.length - a.contacts.length || a.name.localeCompare(b.name))
}

/** A link that is safe to open, or null. "www.site.com" gets https. */
export function websiteHref(website: string | null | undefined): string | null {
  const typed = website?.trim()
  if (!typed) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}
