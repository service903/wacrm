import { Fragment, type ReactNode } from 'react'

import { parseWhatsAppFormatting } from './whatsapp-format'

/**
 * Text with WhatsApp formatting (*bold*, _italic_, ~strike~,
 * ```monospace```) shown as it looks on the phone. Plain strings come
 * back unchanged, so wrappers such as Linkify still see the text.
 */
export function formatWhatsAppText(text: string): ReactNode {
  const spans = parseWhatsAppFormatting(text)
  if (!spans.some((s) => s.bold || s.italic || s.strike || s.code)) return text
  return spans.map((s, i) => {
    let node: ReactNode = s.text
    if (s.code) node = <code className="rounded bg-black/5 px-1 font-mono text-[0.92em] dark:bg-white/10">{node}</code>
    if (s.strike) node = <s>{node}</s>
    if (s.italic) node = <em>{node}</em>
    if (s.bold) node = <strong className="font-semibold">{node}</strong>
    return <Fragment key={i}>{node}</Fragment>
  })
}
