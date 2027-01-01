'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mail, Pencil, Plus, Trash2, UserMinus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { EmailDialog } from '@/components/email/email-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCan } from '@/hooks/use-can';
import { companyRecipients, websiteHref, type Company } from '@/lib/companies/companies';
import { billingFromContact } from '@/lib/contacts/address';
import { formatAmount } from '@/lib/invoices/gst';
import { formatPhoneDisplay } from '@/lib/phone/format';
import { createClient } from '@/lib/supabase/client';
import { fetchAllInChunks } from '@/lib/supabase/paged-query';
import type { Contact } from '@/types';

import { AddPersonDialog } from './add-person-dialog';
import { CompanyForm } from './company-form';

interface Doc {
  id: string;
  kind: 'quotation' | 'invoice';
  number: string;
  date: string;
  total: number;
  customer_name: string;
}

/** One company: its details, its people, and their quotations and invoices. */
export function CompanyDialog({
  companyId,
  onClose,
  onOpenContact,
  onChanged,
  reloadKey,
}: {
  companyId: string | null;
  onClose: () => void;
  onOpenContact: (id: string) => void;
  onChanged: () => void;
  reloadKey: number;
}) {
  const t = useTranslations('Companies');
  const canEdit = useCan('send-messages');
  const [company, setCompany] = useState<Company | null>(null);
  const [people, setPeople] = useState<Contact[]>([]);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [tab, setTab] = useState<'people' | 'documents'>('people');
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    const db = createClient();
    void (async () => {
      const [{ data: c }, { data: p }] = await Promise.all([
        db.from('companies').select('*').eq('id', companyId).maybeSingle(),
        db.from('contacts').select('*').eq('company_id', companyId).order('name').limit(500),
      ]);
      if (cancelled) return;
      if (!c) {
        toast.error(t('notFound'));
        onClose();
        return;
      }
      const rows = (p ?? []) as Contact[];
      setCompany(c as Company);
      setPeople(rows);
      const ids = rows.map((r) => r.id);
      const read = <T,>(table: string, columns: string) =>
        fetchAllInChunks<T, string>(ids, (slice, from, to) =>
          db.from(table).select(columns).in('contact_id', slice).order('created_at', { ascending: false }).range(from, to) as never,
        ).catch(() => [] as T[]);
      type Row = Omit<Doc, 'kind' | 'date'> & { quote_date?: string; invoice_date?: string };
      const [quotes, invoices] = await Promise.all([
        read<Row>('quotations', 'id, number, quote_date, total, customer_name'),
        read<Row>('invoices', 'id, number, invoice_date, total, customer_name'),
      ]);
      if (cancelled) return;
      setDocs(
        [
          ...quotes.map((q) => ({ ...q, kind: 'quotation' as const, date: q.quote_date ?? '' })),
          ...invoices.map((i) => ({ ...i, kind: 'invoice' as const, date: i.invoice_date ?? '' })),
        ].sort((a, b) => b.date.localeCompare(a.date)),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, version, reloadKey, onClose, t]);

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    onChanged();
  }, [onChanged]);

  async function removePerson(p: Contact) {
    if (!window.confirm(t('removeConfirm', { name: p.name || p.email || p.phone }))) return;
    const { error } = await createClient()
      .from('contacts')
      .update({ company_id: null, company: null, updated_at: new Date().toISOString() })
      .eq('id', p.id);
    if (error) toast.error(t('failed'));
    else changed();
  }

  async function removeCompany() {
    if (!company || !window.confirm(t('deleteConfirm', { name: company.name, count: people.length }))) return;
    const { error } = await createClient().from('companies').delete().eq('id', company.id);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    toast.success(t('deleted'));
    onClose();
    onChanged();
  }

  // The one being opened, not the one shown before it.
  const shown = company && company.id === companyId ? company : null;
  const address = shown ? billingFromContact({ ...shown, company: null }) : null;
  const where = address ? [address.address.replace(/\n/g, ', '), address.country].filter(Boolean).join(', ') : '';
  const site = websiteHref(shown?.website);
  const emails = shown ? companyRecipients(shown, people).length : 0;

  const detail = (label: string, value: React.ReactNode) =>
    value ? (
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
        <dd className="break-words text-sm text-foreground">{value}</dd>
      </div>
    ) : null;

  return (
    <>
      <Dialog open={companyId !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="pr-8 text-xl">{shown?.name ?? t('loading')}</DialogTitle>
            <DialogDescription>{shown ? t('people', { count: people.length }) : ''}</DialogDescription>
          </DialogHeader>
          {!shown ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-primary" />
            </div>
          ) : (
            <div className="space-y-5">
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setEmailOpen(true)} disabled={emails === 0} title={emails === 0 ? t('noEmails') : undefined}>
                    <Mail className="size-4" />
                    {t('emailEveryone')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                    <Pencil className="size-4" />
                    {t('edit')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={removeCompany}>
                    <Trash2 className="size-4" />
                    {t('delete')}
                  </Button>
                </div>
              )}
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {detail(t('form.email'), shown.email)}
                {detail(t('form.phone'), shown.phone && formatPhoneDisplay(shown.phone))}
                {detail(t('address'), where)}
                {detail(t('gstin'), shown.gstin)}
                {detail(
                  t('form.website'),
                  shown.website &&
                    (site ? (
                      <a href={site} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
                        {shown.website}
                      </a>
                    ) : (
                      shown.website
                    )),
                )}
                {detail(t('form.notes'), shown.notes && <span className="whitespace-pre-wrap">{shown.notes}</span>)}
              </dl>
              <div>
                <div className="mb-3 flex gap-1 border-b border-border">
                  {(['people', 'documents'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={tab === v}
                      onClick={() => setTab(v)}
                      className={`border-b-2 px-3 py-2 text-sm ${tab === v ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground'}`}
                    >
                      {t(`tabs.${v}`)}
                    </button>
                  ))}
                </div>
                {tab === 'people' ? (
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {people.map((p) => (
                      <li key={p.id} className="relative rounded-lg border border-border bg-background">
                        <button type="button" onClick={() => onOpenContact(p.id)} className="block w-full rounded-lg p-3 pr-11 text-left hover:bg-muted/50">
                          <span className="block truncate font-semibold text-foreground">{p.name || t('unnamed')}</span>
                          {p.job_position && <span className="block truncate text-sm text-foreground">{p.job_position}</span>}
                          <span className="block truncate text-sm text-muted-foreground">{p.email || t('noEmail')}</span>
                          <span className="block truncate text-sm text-muted-foreground">{p.phone ? formatPhoneDisplay(p.phone) : t('noPhone')}</span>
                        </button>
                        {canEdit && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="absolute right-2 top-2 text-muted-foreground"
                            title={t('remove')}
                            aria-label={t('removeName', { name: p.name || p.email || p.phone })}
                            onClick={() => removePerson(p)}
                          >
                            <UserMinus className="size-4" />
                          </Button>
                        )}
                      </li>
                    ))}
                    {canEdit && (
                      <li>
                        <button
                          type="button"
                          onClick={() => setAddOpen(true)}
                          className="flex h-full min-h-20 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-sm font-semibold text-primary hover:bg-muted/50"
                        >
                          <Plus className="size-4" />
                          {t('addPerson')}
                        </button>
                      </li>
                    )}
                  </ul>
                ) : !docs ? (
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                ) : docs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noDocuments')}</p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {docs.map((d) => (
                      <li key={`${d.kind}-${d.id}`}>
                        <Link
                          href={d.kind === 'invoice' ? '/invoices' : '/quotations'}
                          className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 text-sm hover:bg-muted/50"
                        >
                          <span className="min-w-0">
                            <span className="block font-medium text-foreground">{t(`kind.${d.kind}`)} {d.number}</span>
                            <span className="block text-xs text-muted-foreground">{d.customer_name} · {d.date.split('-').reverse().join('/')}</span>
                          </span>
                          <span className="tabular-nums text-foreground">₹{formatAmount(d.total)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {shown && (
        <>
          <CompanyForm open={editOpen} onOpenChange={setEditOpen} company={shown} onSaved={changed} />
          <AddPersonDialog open={addOpen} onOpenChange={setAddOpen} company={shown} onAdded={changed} />
          <EmailDialog open={emailOpen} onOpenChange={setEmailOpen} target={{ companyId: shown.id }} />
        </>
      )}
    </>
  );
}
