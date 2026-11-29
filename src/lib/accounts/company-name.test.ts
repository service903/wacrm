import { describe, expect, it } from 'vitest';
import { normalizeCompanyName, validateCompanyName } from './company-name';

describe('normalizeCompanyName', () => {
  it('trims and collapses spaces', () => {
    expect(normalizeCompanyName('  Legalright   Business  Consultancy ')).toBe(
      'Legalright Business Consultancy',
    );
  });
});

describe('validateCompanyName', () => {
  it('accepts a normal name', () => {
    expect(validateCompanyName('Legalright Business Consultancy')).toBeNull();
  });

  it('rejects empty or one-letter names', () => {
    expect(validateCompanyName('   ')).toBe('tooShort');
    expect(validateCompanyName('L')).toBe('tooShort');
  });

  it('rejects names longer than 80 characters', () => {
    expect(validateCompanyName('x'.repeat(81))).toBe('tooLong');
    expect(validateCompanyName('x'.repeat(80))).toBeNull();
  });
});
