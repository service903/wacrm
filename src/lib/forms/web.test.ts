import { describe, expect, it } from 'vitest'

import type { FormDefinition } from './definition'
import { checkWebAnswers } from './web'

const account = '11111111-1111-1111-1111-111111111111'
const def: FormDefinition = {
  submitLabel: 'Submit',
  pages: [
    {
      title: 'Details',
      fields: [
        { key: 'name', type: 'short_text', label: 'Company', required: true },
        { key: 'kind', type: 'dropdown', label: 'Type', required: false, options: ['Firm', 'Company'] },
        { key: 'ok', type: 'consent', label: 'I agree', required: true },
        { key: 'doc', type: 'document', label: 'PAN card', required: true, pdfOnly: true },
      ],
    },
  ],
}
const path = `account-${account}/web-forms/a/pan.pdf`
const good = { name: ' Acme ', kind: 'Firm', ok: true }

describe('checkWebAnswers', () => {
  it('labels the answers and keeps the files', () => {
    expect(checkWebAnswers(def, good, { doc: [{ path, name: 'pan.pdf' }] }, account)).toEqual({
      answers: [
        { key: 'name', label: 'Company', value: 'Acme' },
        { key: 'kind', label: 'Type', value: 'Firm' },
        { key: 'ok', label: 'I agree', value: 'Yes' },
      ],
      files: [{ key: 'doc', label: 'PAN card', path, name: 'pan.pdf' }],
    })
  })
  it('refuses missing, invented or foreign input', () => {
    const files = { doc: [{ path, name: 'pan.pdf' }] }
    expect(checkWebAnswers(def, { ...good, name: '' }, files, account)).toMatchObject({ key: 'name' })
    expect(checkWebAnswers(def, { ...good, kind: 'Other' }, files, account)).toMatchObject({ key: 'kind' })
    expect(checkWebAnswers(def, good, {}, account)).toMatchObject({ key: 'doc' })
    expect(checkWebAnswers(def, good, { doc: [{ path: 'account-x/web-forms/a.pdf' }] }, account)).toMatchObject({ key: 'doc' })
    expect(checkWebAnswers(def, good, { doc: [{ path: path.replace('.pdf', '.png') }] }, account)).toMatchObject({ key: 'doc' })
  })
})
