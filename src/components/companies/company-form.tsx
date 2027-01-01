'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { ContactAddressFields } from '@/components/contacts/contact-address-fields';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { websiteHref, type Company } from '@/lib/companies/companies';
import { addressChanges, addressFormFrom, addressProblem, EMPTY_ADDRESS, type ContactAddressForm } from '@/lib/contacts/address';
import { isUniqueViolation } from '@/lib/contacts/dedupe';
import { isValidEmail } from '@/lib/email/address';
import { createClient } from '@/lib/supabase/client';

const FIELD = 'bg-muted border-border text-foreground placeholder:text-muted-foreground';
const EMPTY = { name: '', email: '', phone: '', website: '', notes: '' };

/** Add or edit a company. */
export function CompanyForm({
  open,
  onOpenChange,
  company,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null for a new company. */
  company: Company | null;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations('Companies.form');
  const tAddress = useTranslations('ContactAddress');
  const { accountId } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [address, setAddress] = useState<ContactAddressForm>(EMPTY_ADDRESS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm({
      name: company?.name ?? '',
      email: company?.email ?? '',
      phone: company?.phone ?? '',
      website: company?.website ?? '',
      notes: company?.notes ?? '',
    });
    setAddress(addressFormFrom(company));
  }, [open, company]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId) return;
    const name = form.name.trim();
    const email = form.email.trim();
    const website = form.website.trim();
    if (!name) return void toast.error(t('nameRequired'));
    if (email && !isValidEmail(email)) return void toast.error(t('emailInvalid'));
    if (website && !websiteHref(website)) return void toast.error(t('websiteInvalid'));
    const problem = addressProblem(address);
    if (problem) return void toast.error(tAddress(`problem.${problem}`));

    setSaving(true);
    const row = {
      name,
      email: email || null,
      phone: form.phone.trim() || null,
      website: website || null,
      notes: form.notes.trim() || null,
      ...addressChanges(company, address),
      updated_at: new Date().toISOString(),
    };
    const db = createClient();
    const { data, error } = company
      ? await db.from('companies').update(row).eq('id', company.id).select('id').single()
      : await db.from('companies').insert({ ...row, account_id: accountId }).select('id').single();
    setSaving(false);
    if (error || !data) {
      toast.error(isUniqueViolation(error) ? t('duplicate') : t('failed'));
      return;
    }
    toast.success(t('saved'));
    onOpenChange(false);
    onSaved(data.id as string);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{company ? t('editTitle') : t('addTitle')}</DialogTitle>
          <DialogDescription>{t('desc')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="co-name" className="text-muted-foreground">
              {t('name')} <span className="text-red-400">*</span>
            </Label>
            <Input id="co-name" autoFocus maxLength={200} value={form.name} onChange={(e) => set({ name: e.target.value })} className={FIELD} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="co-email" className="text-muted-foreground">{t('email')}</Label>
              <Input id="co-email" type="email" maxLength={254} placeholder="info@example.com" value={form.email} onChange={(e) => set({ email: e.target.value })} className={FIELD} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-phone" className="text-muted-foreground">{t('phone')}</Label>
              <Input id="co-phone" type="tel" maxLength={30} value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={FIELD} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="co-website" className="text-muted-foreground">{t('website')}</Label>
            <Input id="co-website" maxLength={200} placeholder="www.example.com" value={form.website} onChange={(e) => set({ website: e.target.value })} className={FIELD} />
          </div>
          <ContactAddressFields idPrefix="co" value={address} onChange={setAddress} />
          <div className="space-y-1.5">
            <Label htmlFor="co-notes" className="text-muted-foreground">{t('notes')}</Label>
            <Textarea id="co-notes" rows={2} maxLength={1000} value={form.notes} onChange={(e) => set({ notes: e.target.value })} className={FIELD} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
