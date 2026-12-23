'use client';

import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ContactAddressForm } from '@/lib/contacts/address';
import { EXPORT_POS, isValidGstin, PLACES_OF_SUPPLY } from '@/lib/invoices/gst';

const FIELD = 'bg-muted border-border text-foreground placeholder:text-muted-foreground';

/** Address and GST details, shared by Add/Edit contact and the contact panel. */
export function ContactAddressFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: ContactAddressForm;
  onChange: (next: ContactAddressForm) => void;
}) {
  const t = useTranslations('ContactAddress');
  const abroad = value.stateCode === EXPORT_POS;
  const set = (patch: Partial<ContactAddressForm>) => onChange({ ...value, ...patch });
  const id = (name: string) => `${idPrefix}-${name}`;

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium text-foreground">{t('title')}</legend>
      <p className="text-xs text-muted-foreground">{t('hint')}</p>
      <div className="space-y-1.5">
        <Label htmlFor={id('address')} className="text-xs text-muted-foreground">{t('address')}</Label>
        <Textarea
          id={id('address')}
          rows={2}
          maxLength={200}
          value={value.addressLine}
          onChange={(e) => set({ addressLine: e.target.value })}
          placeholder={t('addressPlaceholder')}
          className={FIELD}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id('city')} className="text-xs text-muted-foreground">{t('city')}</Label>
          <Input id={id('city')} maxLength={80} value={value.city} onChange={(e) => set({ city: e.target.value })} className={FIELD} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id('postal')} className="text-xs text-muted-foreground">{t('postalCode')}</Label>
          <Input id={id('postal')} maxLength={12} value={value.postalCode} onChange={(e) => set({ postalCode: e.target.value })} className={FIELD} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id('state')} className="text-xs text-muted-foreground">{t('state')}</Label>
          <select
            id={id('state')}
            value={value.stateCode}
            onChange={(e) => set({ stateCode: e.target.value })}
            className="h-9 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus-visible:border-ring"
          >
            <option value="">{t('stateNone')}</option>
            {PLACES_OF_SUPPLY.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code === EXPORT_POS ? t('outsideIndia') : s.name}
              </option>
            ))}
          </select>
        </div>
        {abroad ? (
          <div className="space-y-1.5">
            <Label htmlFor={id('country')} className="text-xs text-muted-foreground">{t('country')}</Label>
            <Input id={id('country')} maxLength={60} value={value.country} onChange={(e) => set({ country: e.target.value })} className={FIELD} />
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor={id('gstin')} className="text-xs text-muted-foreground">{t('gstin')}</Label>
            <Input
              id={id('gstin')}
              maxLength={15}
              value={value.gstin}
              onChange={(e) => {
                const gstin = e.target.value.toUpperCase().replace(/\s/g, '');
                // The first two digits of a GSTIN are the state.
                set(isValidGstin(gstin) ? { gstin, stateCode: gstin.slice(0, 2) } : { gstin });
              }}
              className={FIELD}
            />
          </div>
        )}
      </div>
    </fieldset>
  );
}
