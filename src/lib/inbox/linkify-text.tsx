import Linkify from 'linkify-react';

import { formatWhatsAppText } from './formatted-text';
import { linkLabel } from './link-label';

interface LinkifyTextProps {
  text: string;
  isAgent: boolean;
  className?: string;
}

/**
 * Render message text with safe, clickable HTTP(S) and www links, and
 * WhatsApp formatting (*bold*, _italic_, ~strike~) as on the phone.
 */
export function LinkifyText({ text, isAgent, className }: LinkifyTextProps) {
  return (
    <Linkify
      as="span"
      className={className}
      options={{
        defaultProtocol: 'https',
        // Stored file links show just the file name; very long links are
        // shortened. The href stays the full link.
        format: (value: string) => linkLabel(value),
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        // wrap-anywhere: a long URL (e.g. a stored file link) breaks inside
        // the bubble instead of widening it and making the chat scroll
        // sideways.
        className: isAgent
          ? 'text-bubble-out-foreground underline underline-offset-2 wrap-anywhere hover:opacity-80'
          : 'text-blue-600 underline underline-offset-2 wrap-anywhere hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300',
        validate: {
          url: (url) => /^https?:\/\//i.test(url) || /^www\./i.test(url),
        },
      }}
    >
      {formatWhatsAppText(text)}
    </Linkify>
  );
}
