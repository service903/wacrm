'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Archive, Download, Loader2, ShieldAlert, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCan } from '@/hooks/use-can';
import { downloadExport } from '@/lib/export/download';

type Kind = 'all' | 'contacts';

export function DataExportSettings() {
  const t = useTranslations('DataExport');
  const canExport = useCan('edit-settings');
  const [busy, setBusy] = useState<Kind | null>(null);

  async function run(kind: Kind) {
    setBusy(kind);
    try {
      if (kind === 'all') await downloadExport('/api/account/export', 'crm-data.zip');
      else await downloadExport('/api/contacts/export', 'contacts.csv');
      toast.success(t('downloaded'));
    } catch (err) {
      toast.error(t('failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  }

  const included = ['contacts', 'chats', 'deals', 'documents', 'forms', 'other'] as const;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('title')}</CardTitle>
          <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {!canExport ? (
            <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-3 rounded-xl border border-border bg-card/50 p-4">
                  <div className="flex items-center gap-2">
                    <Archive className="h-4 w-4 text-primary" aria-hidden />
                    <p className="text-sm font-medium text-foreground">{t('allTitle')}</p>
                  </div>
                  <p className="flex-1 text-xs text-muted-foreground">{t('allBody')}</p>
                  <Button onClick={() => run('all')} disabled={busy !== null} className="w-full sm:w-auto">
                    {busy === 'all' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {busy === 'all' ? t('preparing') : t('allButton')}
                  </Button>
                </div>
                <div className="flex flex-col gap-3 rounded-xl border border-border bg-card/50 p-4">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-primary" aria-hidden />
                    <p className="text-sm font-medium text-foreground">{t('contactsTitle')}</p>
                  </div>
                  <p className="flex-1 text-xs text-muted-foreground">{t('contactsBody')}</p>
                  <Button
                    variant="outline"
                    onClick={() => run('contacts')}
                    disabled={busy !== null}
                    className="w-full sm:w-auto"
                  >
                    {busy === 'contacts' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {busy === 'contacts' ? t('preparing') : t('contactsButton')}
                  </Button>
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-medium text-foreground">{t('includedTitle')}</p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  {included.map((key) => (
                    <li key={key}>{t(`included.${key}`)}</li>
                  ))}
                </ul>
              </div>

              <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <p>{t('privacyNote')}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
