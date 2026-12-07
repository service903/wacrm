import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

/**
 * Broadcast cost estimate - what Meta will roughly charge for a
 * broadcast, split by the recipients' countries.
 *
 * Meta charges per delivered template message, by template category
 * and by the recipient's country. Overseas numbers cost much more than
 * Indian ones (a marketing message to the UAE is about 5 times the
 * Indian price), so the send screen shows this before anything goes
 * out.
 *
 * Rates are Meta's list rates from 1 October 2026, per message. India
 * uses Meta's INR card; other markets use the USD card converted at
 * USD_TO_INR. It is an estimate: Meta only charges delivered messages,
 * and a utility template sent inside an open 24 hour chat is free.
 * Update RATES_AS_OF and the tables when Meta publishes a new card.
 */

export const RATES_AS_OF = '2026-10-01';

/** Rough conversion for markets that Meta prices in USD. */
export const USD_TO_INR = 88;

export type CostCategory = 'marketing' | 'utility';

interface Rate {
  marketing: number;
  utility: number;
}

/** India, INR card (₹ per message). */
const INDIA_INR: Rate = { marketing: 0.8631, utility: 0.115 };

/** USD card ($ per message), by market. */
const MARKET_USD: Record<string, Rate> = {
  AE: { marketing: 0.0576, utility: 0.0157 },
  SA: { marketing: 0.0576, utility: 0.0107 },
  KW: { marketing: 0.0792, utility: 0.044 },
  QA: { marketing: 0.0341, utility: 0.012 },
  GB: { marketing: 0.0635, utility: 0.022 },
  US: { marketing: 0.025, utility: 0.0034 },
  CA: { marketing: 0.025, utility: 0.0034 },
  ID: { marketing: 0.0411, utility: 0.025 },
  PK: { marketing: 0.0473, utility: 0.015 },
  EG: { marketing: 0.0644, utility: 0.0036 },
  DE: { marketing: 0.1365, utility: 0.055 },
  FR: { marketing: 0.0859, utility: 0.03 },
  IT: { marketing: 0.0795, utility: 0.03 },
  ES: { marketing: 0.0707, utility: 0.02 },
  NL: { marketing: 0.1597, utility: 0.05 },
  BR: { marketing: 0.0625, utility: 0.0068 },
  MX: { marketing: 0.0397, utility: 0.0085 },
  CO: { marketing: 0.0125, utility: 0.0008 },
  AR: { marketing: 0.0618, utility: 0.026 },
  CL: { marketing: 0.0889, utility: 0.02 },
  PE: { marketing: 0.0703, utility: 0.03 },
  IL: { marketing: 0.0353, utility: 0.0053 },
  MY: { marketing: 0.086, utility: 0.014 },
  NG: { marketing: 0.0516, utility: 0.0067 },
  ZA: { marketing: 0.0379, utility: 0.0095 },
  TR: { marketing: 0.0109, utility: 0.0009 },
  RU: { marketing: 0.0802, utility: 0.04 },
  REST_AFRICA: { marketing: 0.0225, utility: 0.004 },
  REST_APAC: { marketing: 0.0842, utility: 0.0113 },
  REST_CEE: { marketing: 0.086, utility: 0.0212 },
  REST_LATAM: { marketing: 0.074, utility: 0.0113 },
  REST_ME: { marketing: 0.0392, utility: 0.0091 },
  REST_WE: { marketing: 0.0592, utility: 0.0171 },
  OTHER: { marketing: 0.0604, utility: 0.0077 },
};

const REGIONS: Record<string, string[]> = {
  REST_ME: ['BH', 'JO', 'OM', 'LB', 'IQ', 'YE', 'SY', 'PS'],
  REST_APAC: [
    'AU', 'NZ', 'SG', 'HK', 'JP', 'KR', 'CN', 'TW', 'TH', 'VN', 'PH', 'LK', 'NP', 'BD',
    'MM', 'KH', 'LA', 'MV', 'BT', 'AF', 'MN', 'PG', 'FJ', 'BN', 'TL',
  ],
  REST_WE: ['PT', 'BE', 'IE', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'IS', 'LU', 'GR', 'MT', 'CY'],
  REST_CEE: [
    'PL', 'UA', 'RO', 'CZ', 'HU', 'BG', 'SK', 'HR', 'RS', 'SI', 'LT', 'LV', 'EE', 'BY',
    'MD', 'AL', 'BA', 'MK', 'ME', 'GE', 'AM', 'AZ', 'KZ', 'UZ',
  ],
  REST_LATAM: [
    'VE', 'EC', 'BO', 'PY', 'UY', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'DO', 'CU', 'PR', 'JM',
  ],
  REST_AFRICA: [
    'KE', 'GH', 'TZ', 'UG', 'ET', 'MA', 'DZ', 'TN', 'SN', 'CI', 'CM', 'ZM', 'ZW', 'MZ', 'AO',
    'RW', 'SD', 'LY', 'MU', 'NA', 'BW', 'MW', 'MG',
  ],
};

const COUNTRY_TO_REGION = new Map<string, string>();
for (const [region, countries] of Object.entries(REGIONS)) {
  for (const c of countries) COUNTRY_TO_REGION.set(c, region);
}

/** Meta bills authentication at the utility rate, so two buckets are enough. */
export function costCategory(templateCategory: string | null | undefined): CostCategory {
  return (templateCategory ?? '').toLowerCase() === 'marketing' ? 'marketing' : 'utility';
}

/** Rupees per message for a country (ISO code) and category. */
export function ratePerMessage(country: string | null, category: CostCategory): number {
  if (country === 'IN') return INDIA_INR[category];
  const market =
    (country && MARKET_USD[country] && country) ||
    (country && COUNTRY_TO_REGION.get(country)) ||
    'OTHER';
  return MARKET_USD[market][category] * USD_TO_INR;
}

/**
 * The country of a phone number. Stored numbers are international
 * digits without "+"; a 10 digit number (a CSV row typed the local
 * way) is read as Indian. Returns null when it is not a phone number.
 */
export function phoneCountry(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const raw = phone.trim();
  if (!raw || raw.startsWith('@')) return null;
  let digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`;
  const bare = digits.replace(/^\+/, '');
  if (!digits.startsWith('+') && /^0?[6-9]\d{9}$/.test(bare)) return 'IN';
  const parsed = parsePhoneNumberFromString(`+${bare}`);
  return parsed?.country ?? null;
}

export interface CostLine {
  /** ISO country code, or null for numbers we could not place. */
  country: string | null;
  count: number;
  rate: number;
  subtotal: number;
}

export interface CostEstimate {
  category: CostCategory;
  total: number;
  count: number;
  /** Recipients outside India (including unknown numbers). */
  overseasCount: number;
  overseasTotal: number;
  /** Most expensive first. */
  lines: CostLine[];
}

export function estimateBroadcastCost(
  phones: readonly (string | null | undefined)[],
  templateCategory: string | null | undefined,
): CostEstimate {
  const category = costCategory(templateCategory);
  const counts = new Map<string | null, number>();
  for (const phone of phones) {
    const country = phoneCountry(phone);
    counts.set(country, (counts.get(country) ?? 0) + 1);
  }
  const lines: CostLine[] = [...counts].map(([country, count]) => {
    const rate = ratePerMessage(country, category);
    return { country, count, rate, subtotal: rate * count };
  });
  lines.sort((a, b) => b.subtotal - a.subtotal || b.count - a.count);

  let total = 0;
  let overseasCount = 0;
  let overseasTotal = 0;
  for (const line of lines) {
    total += line.subtotal;
    if (line.country !== 'IN') {
      overseasCount += line.count;
      overseasTotal += line.subtotal;
    }
  }
  return { category, total, count: phones.length, overseasCount, overseasTotal, lines };
}

export function formatRupees(amount: number, fractionDigits = 2): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount);
}
