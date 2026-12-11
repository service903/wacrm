import { describe, expect, it } from 'vitest'

import { emailHtmlDocument, emailHtmlToText, sanitizeEmailHtml } from './rich-html'

describe('sanitizeEmailHtml', () => {
  it('keeps formatting, lists, links and tables', () => {
    const html =
      '<p><strong>Bold</strong> <em>it</em> <u>u</u> <s>s</s> <span style="color: #dc2626">red</span></p>' +
      '<ul><li><p>one</p></li></ul><p style="text-align: center">mid</p>' +
      '<p><a href="https://lglright.com">site</a></p>' +
      '<table><tbody><tr><th><p>Item</p></th><th><p>Fee</p></th></tr><tr><td><p>GST</p></td><td><p>₹999</p></td></tr></tbody></table>'
    const clean = sanitizeEmailHtml(html)
    expect(clean).toContain('<strong>Bold</strong>')
    expect(clean).toContain('<u>u</u>')
    expect(clean).toContain('color:#dc2626')
    expect(clean).toContain('text-align:center')
    expect(clean).toContain('href="https://lglright.com"')
    expect(clean).toContain('target="_blank"')
    expect(clean).toMatch(/<table style="border-collapse:collapse;width:100%/)
    expect(clean).toMatch(/<td style="border:1px solid #d1d5db;padding:6px 8px/)
    expect(clean).toMatch(/<th style="[^"]*font-weight:bold/)
  })

  it('removes anything unsafe', () => {
    const clean = sanitizeEmailHtml(
      '<p onclick="x()">hi</p><script>alert(1)</script><img src=x onerror=alert(1)>' +
        '<a href="javascript:alert(1)">bad</a><iframe src="https://evil"></iframe>' +
        '<p style="background:url(https://evil/x.png);color:red">styled</p><form><input></form>',
    )
    expect(clean).not.toMatch(/script|onclick|onerror|<img|javascript:|iframe|url\(|<form|<input/i)
    expect(clean).toContain('hi')
    expect(clean).toContain('color:red')
  })

  it('gives an empty string when nothing readable is left', () => {
    expect(sanitizeEmailHtml('<p></p><p><br></p>')).toBe('')
    expect(sanitizeEmailHtml('<script>x</script>')).toBe('')
  })
})

describe('text copy', () => {
  it('keeps table cells apart', () => {
    const clean = sanitizeEmailHtml('<p>Fees:</p><table><tr><td>GST</td><td>₹999</td></tr><tr><td>ITR</td><td>₹1,499</td></tr></table><p>Thanks</p>')
    const text = emailHtmlToText(clean)
    expect(text).toContain('GST | ₹999')
    expect(text).toContain('ITR | ₹1,499')
    expect(text).toContain('Thanks')
  })
  it('wraps the HTML in the base font', () => {
    expect(emailHtmlDocument('<p>x</p>')).toMatch(/^<div style="font-family:Arial/)
  })
})
