'use client';

import { useCallback, useEffect, useState } from 'react';
import { Building2, Loader2, Plus, Search, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { suggestCompanies, type Company, type CompanySuggestion } from '@/lib/companies/companies';
import { contactSearchPattern } from '@/lib/contacts/search-filter';
import { formatPhoneDisplay } from '@/lib/phone/format';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/paged-query';

import { CompanyDialog } from './company-dialog';
import { CompanyForm } from './company-form';
import { SuggestionsDialog } from './suggestions-dialog';

const LIMIT = 200;
type Row = Company & { contacts: { count: number }[] };

/** The Companies side of the Contacts page. */
export function CompaniesPanel({
  openId,
  onOpenIdChange,
  onOpenContact,
  reloadKey,
  onPeopleChanged,
}: {
  openId: string | null;
  onOpenIdChange: (id: string | null) => void;
  onOpenContact: (id: string) => void;
  reloadKey: number;
  onPeopleChanged: () => void;
}) {
  const t = useTranslations('Companies');
  const tGate = useTranslations('GatedButton');
  const canEdit = useCan('send-messages');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [version, setVersion] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<CompanySuggestion[]>([]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      let query = createClient().from('companies').select('*, contacts(count)', { count: 'exact' }).order('name').limit(LIMIT);
      const pattern = contactSearchPattern(search);
      if (pattern) query = query.ilike('name', `%${pattern}%`);
      const { data, count, error } = await query;
      if (cancelled) return;
      if (error) toast.error(t('failed'));
      setRows((data ?? []) as Row[]);
      setTotal(count ?? 0);
    }, search ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search, version, reloadKey, t]);

  // Company names typed on contacts that belong to no company yet.
  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    const db = createClient();
    void Promise.all([
      fetchAllPages<{ id: string; name: string | null; company: string | null }>((from, to) =>
        db.from('contacts').select('id, name, company').is('company_id', null).not('company', 'is', null).neq('company', '').order('id').range(from, to),
      ),
      fetchAllPages<{ id: string; name: string }>((from, to) => db.from('companies').select('id, name').order('id').range(from, to)),
    ])
      .then(([contacts, companies]) => {
        if (!cancelled) setSuggestions(suggestCompanies(contacts, companies));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canEdit, version, reloadKey]);

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    onPeopleChanged();
  }, [onPeopleChanged]);
  const close = useCallback(() => onOpenIdChange(null), [onOpenIdChange]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            className="border-border bg-card pl-8 text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <GatedButton canAct={canEdit} gateReason={tGate('reasons.addOrImportContacts')} onClick={() => setAddOpen(true)}>
          <Plus className="size-4" />
          {t('add')}
        </GatedButton>
      </div>

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <Sparkles className="size-4 shrink-0 text-primary" />
            {t('suggest.banner', { count: suggestions.length })}
          </p>
          <Button size="sm" variant="outline" onClick={() => setSuggestOpen(true)}>{t('suggest.review')}</Button>
        </div>
      )}

      {rows === null ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border py-12 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <p className="max-w-sm px-4 text-sm text-muted-foreground">{search.trim() ? t('noMatch') : t('empty')}</p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpenIdChange(c.id)}
                className="flex h-full w-full items-start gap-3 rounded-lg border border-border bg-card p-4 text-left hover:bg-muted/50"
              >
                <span className="rounded-lg bg-primary/10 p-2 text-primary">
                  <Building2 className="size-5" />
                </span>
                <span className="min-w-0 flex-1 text-sm text-muted-foreground">
                  <span className="block truncate text-base font-semibold text-foreground">{c.name}</span>
                  <span className="block">{t('people', { count: c.contacts?.[0]?.count ?? 0 })}</span>
                  {c.email && <span className="block truncate">{c.email}</span>}
                  {c.phone && <span className="block truncate">{formatPhoneDisplay(c.phone)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows && total > rows.length && <p className="text-sm text-muted-foreground">{t('more', { shown: rows.length, total })}</p>}

      <CompanyForm
        open={addOpen}
        onOpenChange={setAddOpen}
        company={null}
        onSaved={(id) => {
          changed();
          onOpenIdChange(id);
        }}
      />
      <SuggestionsDialog open={suggestOpen} onOpenChange={setSuggestOpen} suggestions={suggestions} onDone={changed} />
      <CompanyDialog companyId={openId} onClose={close} onOpenContact={onOpenContact} onChanged={changed} reloadKey={reloadKey} />
    </div>
  );
}
