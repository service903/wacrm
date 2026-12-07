import { describe, expect, it } from 'vitest';

import {
  USD_TO_INR,
  costCategory,
  estimateBroadcastCost,
  formatRupees,
  phoneCountry,
  ratePerMessage,
} from './broadcast-cost';

describe('phoneCountry', () => {
  it('reads stored international numbers', () => {
    expect(phoneCountry('919526015891')).toBe('IN');
    expect(phoneCountry('971501234567')).toBe('AE');
    expect(phoneCountry('447833584639')).toBe('GB');
    expect(phoneCountry('+1 415 555 2671')).toBe('US');
    expect(phoneCountry('0044 7833 584639')).toBe('GB');
  });

  it('reads local 10 digit numbers as Indian', () => {
    expect(phoneCountry('9847012345')).toBe('IN');
    expect(phoneCountry('09847012345')).toBe('IN');
  });

  it('gives null for things that are not phone numbers', () => {
    expect(phoneCountry('')).toBeNull();
    expect(phoneCountry(null)).toBeNull();
    expect(phoneCountry('@someone')).toBeNull();
    expect(phoneCountry('12')).toBeNull();
  });
});

describe('rates', () => {
  it('maps template categories', () => {
    expect(costCategory('Marketing')).toBe('marketing');
    expect(costCategory('Utility')).toBe('utility');
    expect(costCategory('Authentication')).toBe('utility');
    expect(costCategory(undefined)).toBe('utility');
  });

  it('uses the INR card for India and the USD card elsewhere', () => {
    expect(ratePerMessage('IN', 'marketing')).toBe(0.8631);
    expect(ratePerMessage('AE', 'marketing')).toBeCloseTo(0.0576 * USD_TO_INR);
    expect(ratePerMessage('OM', 'marketing')).toBeCloseTo(0.0392 * USD_TO_INR);
    expect(ratePerMessage('ZZ', 'utility')).toBeCloseTo(0.0077 * USD_TO_INR);
    expect(ratePerMessage(null, 'utility')).toBeCloseTo(0.0077 * USD_TO_INR);
  });
});

describe('estimateBroadcastCost', () => {
  it('adds up by country, most expensive first, and counts overseas', () => {
    const est = estimateBroadcastCost(
      ['919526015891', '919847012345', '971501234567', '971501234568', '@handle'],
      'Marketing',
    );
    expect(est.count).toBe(5);
    expect(est.lines.map((l) => [l.country, l.count])).toEqual([
      ['AE', 2],
      [null, 1],
      ['IN', 2],
    ]);
    expect(est.overseasCount).toBe(3);
    const india = 2 * 0.8631;
    expect(est.total).toBeCloseTo(india + est.overseasTotal);
    expect(est.overseasTotal).toBeCloseTo((2 * 0.0576 + 0.0604) * USD_TO_INR);
  });

  it('is zero for no recipients', () => {
    const est = estimateBroadcastCost([], 'Utility');
    expect(est.total).toBe(0);
    expect(est.lines).toEqual([]);
  });

  it('formats rupees the Indian way', () => {
    expect(formatRupees(123456.5)).toBe('₹1,23,456.50');
  });
});
