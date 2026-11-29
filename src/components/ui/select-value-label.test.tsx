import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  collectSelectItems,
} from './select'

/**
 * A closed select used to show its raw value ("7", "openai") in the
 * trigger, because Base UI only learns item labels once the popup has
 * been opened. The wrapper now derives `items` from its <SelectItem>s.
 */
const OPTIONS = [
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
]

function renderClosedSelect(value: string, valueChildren?: React.ReactNode) {
  return renderToStaticMarkup(
    <Select value={value}>
      <SelectTrigger>
        <SelectValue>{valueChildren}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>,
  )
}

describe('Select shows the selected label before it is opened', () => {
  it('renders the label, not the raw value', () => {
    const html = renderClosedSelect('7')
    expect(html).toContain('7 days')
  })

  it('still lets explicit SelectValue children win', () => {
    const html = renderClosedSelect('7', 'Custom text')
    expect(html).toContain('Custom text')
    expect(html).not.toContain('7 days')
  })
})

describe('collectSelectItems', () => {
  it('finds items nested in content, groups and mapped arrays', () => {
    const items = collectSelectItems(
      <>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="openai">OpenAI</SelectItem>
          <div>
            {['anthropic'].map((v) => (
              <SelectItem key={v} value={v}>
                Anthropic
              </SelectItem>
            ))}
          </div>
        </SelectContent>
      </>,
    )
    expect(items).toEqual([
      { value: 'openai', label: 'OpenAI' },
      { value: 'anthropic', label: 'Anthropic' },
    ])
  })

  it('returns nothing when there are no items', () => {
    expect(collectSelectItems(<SelectTrigger />)).toEqual([])
  })
})
