'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { ContactSearchBox } from '@/components/contacts/contact-search-box';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import type { Company } from '@/lib/companies/companies';
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { isValidEmail } from '@/lib/email/address';
import { createClient } from '@/lib/supabase/client';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import type { Contact } from '@/types';

const FIELD = 'bg-muted border-border text-foreground placeholder:text-muted-foreground';
const EMPTY = { name: '', position: '', email: '', phone: '' };

/** Add someone to a company: a new person, or a contact already saved. */
export function AddPersonDialog({
  open,
  onOpenChange,
  company,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company: Company;
  onAdded: () => void;
}) {
  const t = useTranslations('Companies.person');
  const { accountId, user } = useAuth();
  const [mode, setMode] = useState<'new' | 'saved'>('new');
  const [form, setForm] = useState(EMPTY);
  const [picked, setPicked] = useState<Contact | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
     
    setMode('new');
    setForm(EMPTY);
    setPicked(null);
  }, [open]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  function pick(c: Contact) {
    setPicked(c);
    set({ position: c.job_position ?? '', email: c.email ?? '' });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId || !user) return;
    const email = form.email.trim();
    const phone = form.phone.trim();
    if (email && !isValidEmail(email)) return void toast.error(t('emailInvalid'));
    const db = createClient();

    if (mode === 'saved') {
      if (!picked) return;
      setSaving(true);
      const { error } = await db
        .from('contacts')
        .update({ company_id: company.id, job_position: form.position.trim() || null, email: email || null, updated_at: new Date().toISOString() })
        .eq('id', picked.id);
      setSaving(false);
      if (error) return void toast.error(t('failed'));
    } else {
      if (!form.name.trim()) return void toast.error(t('nameRequired'));
      if (!email && !phone) return void toast.error(t('phoneOrEmail'));
      if (phone && !parseInternationalPhone(phone)) return void toast.error(t('phoneCountryCode'));
      setSaving(true);
      try {
        const existing = phone ? await findExistingContact(db, accountId, phone) : null;
        if (existing) {
          // The number is already saved: offer that contact instead of a copy.
          setMode('saved');
          setPicked(existing as unknown as Contact);
          toast.info(t('alreadySaved'));
          return;
        }
        const { error } = await db.from('contacts').insert({
          user_id: user.id,
          account_id: accountId,
          name: form.name.trim(),
          phone,
          email: email || null,
          job_position: form.position.trim() || null,
          company_id: company.id,
        });
        if (error) return void toast.error(isUniqueViolation(error) ? t('alreadySaved') : t('failed'));
      } finally {
        setSaving(false);
      }
    }
    toast.success(t('added'));
    onOpenChange(false);
    onAdded();
  }

  const moving = picked?.company_id && picked.company_id !== company.id ? picked.company : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('desc', { company: company.name })}</DialogDescription>
        </DialogHeader>
        <div className="flex w-fit gap-1 rounded-lg bg-muted p-1">
          {(['new', 'saved'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 text-sm ${mode === m ? 'bg-background font-semibold text-foreground shadow-sm' : 'text-muted-foreground'}`}
            >
              {t(`mode.${m}`)}
            </button>
          ))}
        </div>
        <form onSubmit={save} className="space-y-4">
          {mode === 'new' ? (
            <div className="space-y-1.5">
              <Label htmlFor="cp-name" className="text-muted-foreground">
                {t('name')} <span className="text-red-400">*</span>
              </Label>
              <Input id="cp-name" value={form.name} onChange={(e) => set({ name: e.target.value })} className={FIELD} />
            </div>
          ) : picked ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{picked.name || picked.phone || picked.email}</p>
                {moving && <p className="text-xs text-amber-700 dark:text-amber-300">{t('moves', { company: moving })}</p>}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setPicked(null)}>{t('change')}</Button>
            </div>
          ) : (
            <ContactSearchBox id="cp-search" onPick={pick} />
          )}
          {(mode === 'new' || picked) && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="cp-position" className="text-muted-foreground">{t('position')}</Label>
                <Input id="cp-position" maxLength={100} placeholder={t('positionPlaceholder')} value={form.position} onChange={(e) => set({ position: e.target.value })} className={FIELD} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cp-email" className="text-muted-foreground">{t('email')}</Label>
                <Input id="cp-email" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} className={FIELD} />
              </div>
            </>
          )}
          {mode === 'new' && (
            <div className="space-y-1.5">
              <Label htmlFor="cp-phone" className="text-muted-foreground">{t('phone')}</Label>
              <Input id="cp-phone" type="tel" placeholder="+91 98470 12345" value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={FIELD} />
              <p className="text-xs text-muted-foreground">{t('phoneHint')}</p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
            <Button type="submit" disabled={saving || (mode === 'saved' && !picked)}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t('add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
