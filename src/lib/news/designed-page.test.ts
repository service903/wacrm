import { describe, expect, it } from 'vitest'

import { designedPageDocument, designWarnings, HTML_MAX, NEWS_FRAME_SANDBOX } from './designed-page'
import { parseNewsInput } from './template'

describe('designed pages', () => {
  it('never lets the pasted page run scripts, send forms or act as the CRM', () => {
    expect(NEWS_FRAME_SANDBOX).not.toMatch(/scripts|forms|same-origin|top-navigation/)
  })

  it('leaves a full page as it is and wraps a fragment', () => {
    const full = '<!DOCTYPE html><html><body><p>Hi</p></body></html>'
    expect(designedPageDocument(full)).toBe(full)
    expect(designedPageDocument('<p>Hi</p>')).toMatch(/^<!doctype html>.*<p>Hi<\/p><\/body><\/html>$/)
  })

  it('opens links in a new tab, but not links within the page', () => {
    const out = designedPageDocument('<a class="b" target="_self" href="https://example.com/?a>b">x</a><a href="#top">y</a><abbr>z</abbr>')
    expect(out).toContain('<a target="_blank" rel="noopener noreferrer" class="b" href="https://example.com/?a>b">')
    expect(out).toContain('<a href="#top">y</a><abbr>z</abbr>')
  })

  it('warns about scripts and files on the computer', () => {
    expect(designWarnings('<img src="https://x.com/a.png"><img src="data:image/png;base64,AA">')).toEqual({ scripts: false, localFiles: false })
    expect(designWarnings('<img alt="" src="logo.png"><script>1</script>')).toEqual({ scripts: true, localFiles: true })
  })

  it('can be sent without plain text, but not when too long', () => {
    const base = { title: 'Hello', body: '', tag_ids: ['3f2b8c1e-1d2a-4b5c-8d9e-0a1b2c3d4e5f'], template_name: 'news_update', action: 'send_now' }
    const r = parseNewsInput({ ...base, body_html: ' <p>Hi</p> ' })
    expect('value' in r && r.value.body_html).toBe('<p>Hi</p>')
    expect('error' in parseNewsInput({ ...base, body_html: '  ' })).toBe(true)
    expect('error' in parseNewsInput({ ...base, body_html: 'x'.repeat(HTML_MAX + 1) })).toBe(true)
  })
})
