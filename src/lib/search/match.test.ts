import { describe, expect, it } from 'vitest';
import { filterBySearch, matchesSearch, normalizeForSearch } from './match';

describe('normalizeForSearch', () => {
  it('lower-cases and treats underscores, hyphens and dots as spaces', () => {
    expect(normalizeForSearch('Australian_PR-Week.8')).toBe('australian pr week 8');
  });

  it('ignores accents', () => {
    expect(normalizeForSearch('Únete Café')).toBe('unete cafe');
  });
});

describe('matchesSearch', () => {
  const name = 'australian_pr_week_8_your_pr_roadmap';

  it('matches every query word in any order', () => {
    expect(matchesSearch('week 8', [name])).toBe(true);
    expect(matchesSearch('roadmap pr', [name])).toBe(true);
    expect(matchesSearch('WEEK_8', [name])).toBe(true);
  });

  it('requires all words to be present', () => {
    expect(matchesSearch('week 9', [name])).toBe(false);
  });

  it('searches across several fields and skips empty ones', () => {
    expect(matchesSearch('good connect', [name, null, 'Good to connect again'])).toBe(true);
  });

  it('matches everything for an empty or blank query', () => {
    expect(matchesSearch('', [name])).toBe(true);
    expect(matchesSearch('   ', [name])).toBe(true);
  });
});

describe('filterBySearch', () => {
  const items = [
    { name: 'crm_week_1_your_customers_are_on_whatsapp', category: 'Marketing' },
    { name: 'hello_world', category: 'Utility' },
  ];

  it('keeps only matching items', () => {
    expect(filterBySearch(items, 'utility', (i) => [i.name, i.category])).toEqual([items[1]]);
  });

  it('returns the same list for an empty query', () => {
    expect(filterBySearch(items, '', (i) => [i.name])).toBe(items);
  });
});
