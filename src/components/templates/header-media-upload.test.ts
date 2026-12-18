import { describe, expect, it } from 'vitest';
import { mediaFileLabel } from './header-media-upload';

describe('mediaFileLabel', () => {
  it('shows the file name from a storage link, without the upload timestamp', () => {
    expect(
      mediaFileLabel(
        'https://x.supabase.co/storage/v1/object/public/chat-media/account-1/1734500000000-Partner_program.pdf',
      ),
    ).toBe('Partner_program.pdf');
  });

  it('decodes spaces and keeps names that have no timestamp', () => {
    expect(mediaFileLabel('https://example.com/files/GeM%20brochure.pdf')).toBe('GeM brochure.pdf');
  });

  it('returns an empty string when there is no link', () => {
    expect(mediaFileLabel('')).toBe('');
    expect(mediaFileLabel(null)).toBe('');
  });
});
