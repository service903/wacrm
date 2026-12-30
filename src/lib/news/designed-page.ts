// ============================================================
// Designed pages for updates (migration 134). Safe in the browser.
//
// The pasted HTML is only ever shown inside a sandboxed frame without
// scripts, forms or our own origin (NEWS_FRAME_SANDBOX), because the
// public page lives on the same address as the CRM itself.
// ============================================================

export const HTML_MAX = 1_000_000

/** No allow-scripts, allow-forms or allow-same-origin: keep it that way. */
export const NEWS_FRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox'

/** Links to other pages open in a new tab: most sites refuse to open inside a frame. */
function openLinksOutside(html: string): string {
  return html.replace(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
    const href = /\shref\s*=\s*["']?\s*([^"'\s>]*)/i.exec(tag)?.[1] ?? ''
    if (!href || href.startsWith('#')) return tag
    const clean = tag.replace(/\s(?:target|rel)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    return `${clean.slice(0, 2)} target="_blank" rel="noopener noreferrer"${clean.slice(2)}`
  })
}

/** The full document for the frame. A pasted fragment gets a plain page around it. */
export function designedPageDocument(html: string): string {
  const body = openLinksOutside(html)
  if (/<html[\s>]|<body[\s>]/i.test(body)) return body
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#0f1b24}img{max-width:100%;height:auto}</style></head><body>${body}</body></html>`
}

export interface DesignWarnings {
  /** Scripts, forms or embedded pages, which do not work for the client. */
  scripts: boolean
  /** Pictures or styles kept on the computer, which clients cannot load. */
  localFiles: boolean
}

export function designWarnings(html: string): DesignWarnings {
  let localFiles = false
  for (const m of html.matchAll(/<(?:img|link|source)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']*)["']/gi)) {
    if (m[1] && !/^(?:https?:|data:|\/\/)/i.test(m[1].trim())) localFiles = true
  }
  return { scripts: /<(?:script|form|iframe)\b/i.test(html), localFiles }
}
