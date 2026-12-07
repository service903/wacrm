'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, IndianRupee, Loader2 } from 'lucide-react';

import { RATES_AS_OF, formatRupees, type CostEstimate } from '@/lib/broadcast-cost';

const MAX_ROWS = 6;

function useCountryName() {
  const locale = useLocale();
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([locale], { type: 'region' });
  } catch {
    names = null;
  }
  return (code: string) => names?.of(code) ?? code;
}

export function CostEstimateCard({
  estimate,
  loading,
}: {
  estimate: CostEstimate | null;
  loading: boolean;
}) {
  const t = useTranslations('Broadcasts.wizard.cost');
  const locale = useLocale();
  const countryName = useCountryName();
  const ratesDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${RATES_AS_OF}T00:00:00`),
  );

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-card/50 p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        {t('loading')}
      </div>
    );
  }
  if (!estimate || estimate.count === 0) return null;

  const shown = estimate.lines.slice(0, MAX_ROWS);
  const hidden = estimate.lines.slice(MAX_ROWS);
  const hiddenCount = hidden.reduce((n, l) => n + l.count, 0);
  const hiddenTotal = hidden.reduce((n, l) => n + l.subtotal, 0);
  const overseasShare = estimate.total > 0 ? Math.round((estimate.overseasTotal / estimate.total) * 100) : 0;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{t('title')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('subtitle', { count: estimate.count, category: t(`category.${estimate.category}`) })}
          </p>
        </div>
        <div className="flex items-center gap-1 text-2xl font-semibold tabular-nums text-foreground">
          <IndianRupee className="h-5 w-5 text-primary" aria-hidden />
          <span>{formatRupees(estimate.total).replace('₹', '')}</span>
        </div>
      </div>

      {estimate.overseasCount > 0 && (
        <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            {t('overseasWarning', {
              count: estimate.overseasCount,
              amount: formatRupees(estimate.overseasTotal),
              share: overseasShare,
            })}
          </p>
        </div>
      )}

      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 font-normal">{t('country')}</th>
            <th className="py-1 text-right font-normal">{t('messages')}</th>
            <th className="py-1 text-right font-normal">{t('perMessage')}</th>
            <th className="py-1 text-right font-normal">{t('cost')}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {shown.map((line) => (
            <tr key={line.country ?? 'unknown'} className="border-t border-border/60">
              <td className="py-1.5 text-foreground">
                {line.country ? countryName(line.country) : t('unknownCountry')}
              </td>
              <td className="py-1.5 text-right text-foreground">{line.count.toLocaleString(locale)}</td>
              <td className="py-1.5 text-right text-muted-foreground">{formatRupees(line.rate)}</td>
              <td className="py-1.5 text-right font-medium text-foreground">{formatRupees(line.subtotal)}</td>
            </tr>
          ))}
          {hidden.length > 0 && (
            <tr className="border-t border-border/60">
              <td className="py-1.5 text-foreground">{t('otherCountries', { count: hidden.length })}</td>
              <td className="py-1.5 text-right text-foreground">{hiddenCount.toLocaleString(locale)}</td>
              <td />
              <td className="py-1.5 text-right font-medium text-foreground">{formatRupees(hiddenTotal)}</td>
            </tr>
          )}
        </tbody>
      </table>

      <p className="text-[11px] leading-relaxed text-muted-foreground">{t('footnote', { date: ratesDate })}</p>
    </div>
  );
}
