import { describe, expect, it } from 'vitest'

import { bodyToHtml, bodyToText, personalize, renderCampaignEmail, safeColor, safeUrl } from './campaign-render'

describe('personalize', () => {
  it('fills fields and falls back when a value is missing', () => {
    expect(personalize('Hi {first_name|there}!', { name: 'Ravi Kumar' })).toBe('Hi Ravi!')
    expect(personalize('Hi {first_name|there}!', { name: '' })).toBe('Hi there!')
    expect(personalize('Hi {first_name}!', {})).toBe('Hi !')
    expect(personalize('{name} <{email}> at {company}', { name: 'A B', email: 'a@b.co', company: 'X' })).toBe('A B <a@b.co> at X')
  })

  it('leaves unknown fields as typed', () => {
    expect(personalize('Price {price}', { name: 'Ravi' })).toBe('Price {price}')
  })

  it('escapes the filled value only', () => {
    expect(personalize('Hi {name}', { name: '<b>x</b>' }, (s) => s.replace(/</g, '&lt;'))).toBe('Hi &lt;b>x&lt;/b>')
  })
})

describe('safeUrl / safeColor', () => {
  it('allows only web and mail links', () => {
    expect(safeUrl('https://x.com/a')).toBe('https://x.com/a')
    expect(safeUrl('mailto:a@b.co')).toBe('mailto:a@b.co')
    expect(safeUrl('javascript:alert(1)')).toBe('#')
    expect(safeUrl('data:text/html,hi')).toBe('#')
  })

  it('falls back to the default colour', () => {
    expect(safeColor('#ABCDEF')).toBe('#ABCDEF')
    expect(safeColor('red')).toBe('#0b3954')
    expect(safeColor('#123;background:url(x)')).toBe('#0b3954')
  })
})

describe('bodyToHtml', () => {
  it('turns the markup into email HTML', () => {
    const html = bodyToHtml(
      [
        '# Never miss a customer',
        'Hello,\nsecond line with **bold** and [a link](https://x.com).',
        '- one\n- two',
        '---',
        '[button: Book a demo](https://x.com/demo)',
        '![Team](https://x.com/team.png)',
      ].join('\n\n'),
      '#112233',
    )
    expect(html).toContain('<h1')
    expect(html).toContain('Never miss a customer</h1>')
    expect(html).toContain('Hello,<br>second line with <strong>bold</strong>')
    expect(html).toContain('<a href="https://x.com" style="color:#112233')
    expect(html).toContain('<li style="margin:0 0 6px">one</li>')
    expect(html).toContain('<hr')
    expect(html).toContain('background:#112233')
    expect(html).toContain('>Book a demo</a>')
    expect(html).toContain('<img src="https://x.com/team.png" alt="Team"')
  })

  it('escapes typed HTML and refuses unsafe links', () => {
    const html = bodyToHtml('<script>alert(1)</script> [x](javascript:alert(1))\n\n[button: Go](javascript:alert(1))')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('javascript:')
  })

  it('keeps & in link addresses working', () => {
    expect(bodyToHtml('[x](https://x.com/?a=1&b=2)')).toContain('href="https://x.com/?a=1&amp;b=2"')
  })
})

describe('bodyToText', () => {
  it('gives a readable plain-text version', () => {
    expect(bodyToText('# Hi\n\n**Bold** [site](https://x.com)\n\n[button: Go](https://x.com/go)')).toBe(
      'Hi\n\nBold site (https://x.com)\n\nGo: https://x.com/go',
    )
  })
})

describe('renderCampaignEmail', () => {
  const base = {
    subject: 'Offer for {first_name|you}',
    previewText: 'Only this week',
    body: 'Hello {first_name|there},\n\nWelcome.',
    accentColor: '#0b3954',
    sender: { name: 'Legalright <CRM>', address: 'Kochi\nIndia' },
    recipient: { name: 'Priya <Nair>', email: 'p@x.co' },
    unsubscribeUrl: 'https://crm.example.com/unsubscribe/abc.def',
  }

  it('personalizes subject, body and text, escaping names in HTML', () => {
    const r = renderCampaignEmail(base)
    expect(r.subject).toBe('Offer for Priya')
    expect(r.html).toContain('Hello Priya,')
    expect(r.html).toContain('Legalright &lt;CRM&gt;')
    expect(r.html).toContain('Kochi<br>India')
    expect(r.html).toContain('Only this week')
    expect(r.text).toContain('Hello Priya,')
    expect(r.text).toContain('Unsubscribe: https://crm.example.com/unsubscribe/abc.def')
  })

  it('always carries the unsubscribe link', () => {
    const r = renderCampaignEmail(base)
    expect(r.html).toContain('href="https://crm.example.com/unsubscribe/abc.def"')
  })

  it('keeps the subject on one line', () => {
    expect(renderCampaignEmail({ ...base, subject: 'a\r\nb' }).subject).toBe('a b')
  })
})
