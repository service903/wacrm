'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { companyKey, type CompanySuggestion } from '@/lib/companies/companies';
import { createClient } from '@/lib/supabase/client';
import { chunk } from '@/lib/supabase/paged-query';

/** Make companies from the names already typed on contacts, one tick each. */
export function SuggestionsDialog({
  open,
  onOpenChange,
  suggestions,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suggestions: CompanySuggestion[];
  onDone: () => void;
}) {
  const t = useTranslations('Companies.suggest');
  const { accountId } = useAuth();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const chosen = suggestions.filter((s) => ticked.has(companyKey(s.name)));

  async function create() {
    if (!accountId || chosen.length === 0) return;
    setSaving(true);
    const db = createClient();
    let made = 0;
    try {
      for (const s of chosen) {
        let id = s.companyId;
        if (!id) {
          const { data, error } = await db.from('companies').insert({ account_id: accountId, name: s.name }).select('id').single();
          if (error) throw error;
          id = data.id as string;
        }
        for (const part of chunk(s.contacts)) {
          const { error } = await db.from('contacts').update({ company_id: id }).in('id', part.map((c) => c.id));
          if (error) throw error;
        }
        made++;
      }
      toast.success(t('done', { count: made }));
      onOpenChange(false);
    } catch {
      toast.error(t('failed', { done: made, total: chosen.length }));
    } finally {
      setTicked(new Set());
      setSaving(false);
      onDone();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('desc')}</DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <Checkbox
            checked={chosen.length > 0 && chosen.length === suggestions.length}
            indeterminate={chosen.length > 0 && chosen.length < suggestions.length}
            onCheckedChange={(on) => setTicked(on === true ? new Set(suggestions.map((s) => companyKey(s.name))) : new Set())}
          />
          {t('all')}
        </label>
        <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {suggestions.map((s) => {
            const key = companyKey(s.name);
            const names = s.contacts.map((c) => c.name || t('unnamed'));
            return (
              <li key={key}>
                <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                  <Checkbox
                    className="mt-0.5"
                    checked={ticked.has(key)}
                    onCheckedChange={(on) =>
                      setTicked((prev) => {
                        const next = new Set(prev);
                        if (on === true) next.add(key);
                        else next.delete(key);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-foreground">{s.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {names.slice(0, 4).join(', ')}
                      {names.length > 4 && ` +${names.length - 4}`}
                      {s.companyId && ` · ${t('joins')}`}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button onClick={create} disabled={saving || chosen.length === 0}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t('create', { count: chosen.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
