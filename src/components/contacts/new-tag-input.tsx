'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Tag } from '@/types';

// Same palette as Settings > Tags; new tags take the next colour in turn.
const COLORS = ['#10b981', '#3b82f6', '#f97316', '#8b5cf6', '#ec4899', '#06b6d4', '#f59e0b', '#ef4444'];

interface NewTagInputProps {
  /** Tags already loaded, so a typed name that exists is picked, not duplicated. */
  existingTags: Tag[];
  /** Called with the new (or matching existing) tag so the caller can select it. */
  onCreated: (tag: Tag) => void;
}

/**
 * Create a tag without leaving the contact: type a name, press Enter or Add.
 * Shown only to owners and admins (tag creation is settings-class, same rule
 * as Settings > Tags and the database policy).
 */
export function NewTagInput({ existingTags, onCreated }: NewTagInputProps) {
  const t = useTranslations('Contacts.newTag');
  const { user, accountId, canEditSettings } = useAuth();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  if (!canEditSettings) return null;

  async function create() {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    const match = existingTags.find((tag) => tag.name.trim().toLowerCase() === trimmed.toLowerCase());
    if (match) {
      onCreated(match);
      setName('');
      return;
    }
    if (!user || !accountId) {
      toast.error(t('failed'));
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from('tags')
      .insert({
        user_id: user.id,
        account_id: accountId,
        name: trimmed,
        color: COLORS[existingTags.length % COLORS.length],
      })
      .select('*')
      .single();
    setSaving(false);
    if (error || !data) {
      toast.error(t('failed'));
      return;
    }
    toast.success(t('created', { name: trimmed }));
    setName('');
    onCreated(data as Tag);
  }

  return (
    <div className="flex items-center gap-2">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void create();
          }
        }}
        placeholder={t('placeholder')}
        maxLength={50}
        className="h-8 text-sm"
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void create()}
        disabled={!name.trim() || saving}
        className="h-8 shrink-0"
      >
        {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
        {t('add')}
      </Button>
    </div>
  );
}
