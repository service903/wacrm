// Forms opened in a web browser (migration 133): checking what a visitor
// typed against the form. Pure, so the page and the server agree.

import { allFields, cleanOptions, TEXT_CHECKS, UPLOAD_TYPES, type FormDefinition, type FormField } from '@/lib/forms/definition'

export const WEB_MAX_FILE_BYTES = 10 * 1024 * 1024
export const WEB_MAX_FILES_PER_FIELD = 5
export const WEB_MAX_FILES = 10
export const WEB_FILE_RE = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?)$/i

/** What the visitor entered: text, a ticked box, or several choices. */
export type WebValue = string | boolean | string[]
export interface WebFile {
  path: string
  name: string
}

export function webFilePrefix(accountId: string): string {
  return `account-${accountId}/web-forms/`
}

/** File types allowed for one upload question. */
export function acceptedFile(field: FormField, name: string): boolean {
  if (field.type === 'photo') return /\.(jpe?g|png|webp|heic)$/i.test(name)
  return field.pdfOnly ? /\.pdf$/i.test(name) : WEB_FILE_RE.test(name)
}

export interface WebAnswers {
  answers: { key: string; label: string; value: string }[]
  files: { key: string; label: string; path: string; name: string }[]
}

export function checkWebAnswers(
  def: FormDefinition,
  values: Record<string, unknown>,
  files: Record<string, unknown>,
  accountId: string,
): WebAnswers | { error: string; key: string } {
  const out: WebAnswers = { answers: [], files: [] }
  for (const field of allFields(def)) {
    if (field.type === 'paragraph') continue
    const { key, label } = field
    const bad = (error: string) => ({ error, key })
    const missing = () => bad(`Please answer: ${label}`)

    if (UPLOAD_TYPES.has(field.type)) {
      const list = (Array.isArray(files[key]) ? (files[key] as unknown[]) : []).slice(0, WEB_MAX_FILES_PER_FIELD)
      const kept: WebAnswers['files'] = []
      for (const f of list) {
        const { path, name } = (f ?? {}) as Partial<WebFile>
        // Only files uploaded through this account's own web forms.
        if (typeof path !== 'string' || !path.startsWith(webFilePrefix(accountId)) || path.includes('..')) return bad(`Attach the file again: ${label}`)
        if (!acceptedFile(field, path)) return bad(`This file type is not accepted: ${label}`)
        kept.push({ key, label, path, name: (typeof name === 'string' ? name : 'file').slice(0, 120) })
      }
      if (field.required && kept.length === 0) return bad(`Please attach: ${label}`)
      out.files.push(...kept)
      continue
    }

    const raw = values[key]
    let value = ''
    if (field.type === 'consent') {
      if (raw === true) value = 'Yes'
    } else if (field.type === 'multi_choice') {
      const allowed = cleanOptions(field.options)
      value = allowed.filter((o) => Array.isArray(raw) && raw.includes(o)).join(', ')
    } else {
      value = typeof raw === 'string' ? raw.trim().slice(0, 2000) : ''
    }
    if (!value) {
      if (field.required) return missing()
      continue
    }
    if ((field.type === 'dropdown' || field.type === 'single_choice') && !cleanOptions(field.options).includes(value)) return missing()
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return bad(`Enter a valid email: ${label}`)
    if (field.type === 'phone' && !/^\+?[0-9 ]{7,16}$/.test(value)) return bad(`Enter a valid number: ${label}`)
    if (field.type === 'number' && !/^-?[0-9]+([.][0-9]+)?$/.test(value)) return bad(`Enter numbers only: ${label}`)
    if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return bad(`Choose a date: ${label}`)
    if (field.check && field.type === 'short_text' && !new RegExp(TEXT_CHECKS[field.check].pattern).test(value)) {
      return bad(`${label}: ${TEXT_CHECKS[field.check].hint}`)
    }
    out.answers.push({ key, label, value })
  }
  if (out.files.length > WEB_MAX_FILES) return { error: `Attach at most ${WEB_MAX_FILES} files.`, key: '' }
  return out
}
