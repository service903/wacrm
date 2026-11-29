import { describe, expect, it } from 'vitest';
import { isPlatformAdminEmail, platformAdminEmails } from './platform';

describe('platformAdminEmails', () => {
  it('parses a comma-separated list, lower-cased', () => {
    expect(platformAdminEmails(' Service@LglRight.com, ops@x.com ,')).toEqual([
      'service@lglright.com',
      'ops@x.com',
    ]);
  });

  it('is empty when unset, so nobody is an operator by default', () => {
    expect(platformAdminEmails(undefined)).toEqual([]);
    expect(platformAdminEmails('')).toEqual([]);
  });
});

describe('isPlatformAdminEmail', () => {
  const allow = ['service@lglright.com'];

  it('accepts a listed, confirmed email in any letter case', () => {
    expect(isPlatformAdminEmail('SERVICE@lglright.com', true, allow)).toBe(true);
  });

  it('rejects an unconfirmed email even if listed', () => {
    expect(isPlatformAdminEmail('service@lglright.com', false, allow)).toBe(false);
  });

  it('rejects other or missing emails', () => {
    expect(isPlatformAdminEmail('someone@else.com', true, allow)).toBe(false);
    expect(isPlatformAdminEmail(null, true, allow)).toBe(false);
    expect(isPlatformAdminEmail('service@lglright.com', true, [])).toBe(false);
  });
});
