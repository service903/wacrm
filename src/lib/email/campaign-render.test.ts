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

describe('renderCampaignEmail with pasted HTML', () => {
  const base = {
    subject: 'Hi {first_name|there}',
    previewText: 'Inside: our offer',
    bodyFormat: 'html' as const,
    accentColor: '#0b3954',
    sender: { name: 'Legalright', address: 'Kochi\nIndia' },
    recipient: { name: 'Priya <Nair>', email: 'p@x.co' },
    unsubscribeUrl: 'https://crm.example.com/unsubscribe/a.b?x=1&y=2',
  }
  const design =
    '<!DOCTYPE html><html><head><style>.btn{color:red}</style></head><body class="x"><table><tr><td>Hello {first_name|friend}</td></tr></table>' +
    '<a href="{unsubscribe_url}">Stop emails</a><script>alert(1)</script></body></html>'

  it('sends the design as it is, with fields filled and the link placed', () => {
    const r = renderCampaignEmail({ ...base, body: design })
    expect(r.subject).toBe('Hi Priya')
    expect(r.html).toContain('<style>.btn{color:red}</style>')
    expect(r.html).toContain('Hello Priya')
    expect(r.html).toContain('<a href="https://crm.example.com/unsubscribe/a.b?x=1&amp;y=2">Stop emails</a>')
    expect(r.html).not.toContain('{unsubscribe_url}')
    expect(r.html).not.toContain('<script')
    // Only one unsubscribe link: no footer added when the design has its own.
    expect(r.html.match(/unsubscribe\/a\.b/g)).toHaveLength(1)
  })

  it('puts the hidden preview line right after <body>', () => {
    const r = renderCampaignEmail({ ...base, body: design })
    expect(r.html).toMatch(/<body class="x"><div style="display:none[^>]*>Inside: our offer/)
    expect(r.text).not.toContain('Inside: our offer')
  })

  it('adds an unsubscribe footer before </body> when the design has no link', () => {
    const r = renderCampaignEmail({ ...base, body: '<html><body><p>Offer</p></body></html>' })
    expect(r.html).toMatch(/Unsubscribe<\/a><\/div><\/body>/)
    expect(r.html).toContain('Kochi, India')
    expect(r.text).toContain('Unsubscribe: https://crm.example.com/unsubscribe/a.b?x=1&y=2')
  })

  it('wraps a bare fragment in a full document', () => {
    const r = renderCampaignEmail({ ...base, body: '<p>Just a fragment</p>' })
    expect(r.html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(r.html).toContain('<p>Just a fragment</p>')
    expect(r.html).toContain('<title>Hi Priya</title>')
    expect(r.html).toContain('Unsubscribe</a>')
  })

  it('escapes names filled into the design', () => {
    const r = renderCampaignEmail({ ...base, body: '<p>{name}</p>' })
    expect(r.html).toContain('<p>Priya &lt;Nair&gt;</p>')
  })
})
