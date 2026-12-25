'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Bookmark, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import type { AudienceConfig } from '@/lib/broadcast-audience';

interface Saved {
  id: string;
  name: string;
  config: AudienceConfig;
}

/** Rules can be kept; a ticked list or a CSV file cannot. */
const KEEPABLE = ['all', 'tags', 'custom_field'];

export function SavedAudiences({
  audience,
  canSave,
  onUse,
}: {
  audience: AudienceConfig;
  canSave: boolean;
  onUse: (audience: AudienceConfig) => void;
}) {
  const t = useTranslations('Broadcasts.wizard.saved');
  const { accountId } = useAuth();
  const [list, setList] = useState<Saved[]>([]);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  // Bumped after a save or delete, to read the list again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void createClient()
      .from('saved_audiences')
      .select('id, name, config')
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setList((data as Saved[] | null) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  async function save() {
    if (!accountId) return;
    setBusy(true);
    const { error } = await createClient()
      .from('saved_audiences')
      .insert({
        account_id: accountId,
        name: name.trim(),
        config: {
          type: audience.type,
          tagIds: audience.tagIds,
          customField: audience.customField,
          excludeTagIds: audience.excludeTagIds,
        },
      });
    setBusy(false);
    if (error) {
      toast.error(error.code === '23505' ? t('nameTaken') : t('failed'));
      return;
    }
    setName('');
    toast.success(t('savedToast'));
    setVersion((v) => v + 1);
  }

  async function remove() {
    const { error } = await createClient().from('saved_audiences').delete().eq('id', selected);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    setSelected('');
    setVersion((v) => v + 1);
  }

  const keepable = canSave && KEEPABLE.includes(audience.type);
  if (list.length === 0 && !keepable) return null;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Bookmark className="h-4 w-4" />
        {t('title')}
      </p>
      {list.length > 0 && (
        <div className="flex items-center gap-2">
          <select
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              const found = list.find((s) => s.id === e.target.value);
              // An empty exclude list is kept, so it is not filled in again.
              if (found) onUse({ ...found.config, excludeTagIds: found.config.excludeTagIds ?? [] });
            }}
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
          >
            <option value="">{t('choose')}</option>
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {selected && (
            <Button variant="outline" size="icon" onClick={remove} aria-label={t('delete')}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      )}
      {keepable && (
        <div className="flex items-center gap-2">
          <input
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('namePlaceholder')}
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
          />
          <Button variant="outline" onClick={save} disabled={busy || !name.trim()}>
            {t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}
