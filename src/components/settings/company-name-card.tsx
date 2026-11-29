'use client';

import { useEffect, useState } from 'react';
import { Building2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  COMPANY_NAME_MAX,
  normalizeCompanyName,
  validateCompanyName,
} from '@/lib/accounts/company-name';

/**
 * Company name — shown in invites ("Join <company> on Legalright CRM"),
 * the sidebar and the operator's /platform page. Owners and admins can
 * change it (RLS policy accounts_update requires admin or above).
 */
export function CompanyNameCard() {
  const t = useTranslations('Settings.companyName');
  const { account, accountId, canEditSettings, profileLoading, refreshProfile } = useAuth();
  const current = account?.name ?? '';
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(current);
  }, [current]);

  const error = validateCompanyName(value);
  const dirty = normalizeCompanyName(value) !== current;

  async function handleSave() {
    if (!accountId || !dirty || error) return;
    setSaving(true);
    const { error: saveErr } = await createClient()
      .from('accounts')
      .update({ name: normalizeCompanyName(value) })
      .eq('id', accountId);
    if (saveErr) {
      toast.error(t('saveFailed'));
      setSaving(false);
      return;
    }
    await refreshProfile();
    setSaving(false);
    toast.success(t('saveSuccess'));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Building2 className="size-4 text-primary" />
          {t('title')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:max-w-md">
          <Label htmlFor="company-name" className="text-muted-foreground">
            {t('label')}
          </Label>
          <Input
            id="company-name"
            value={value}
            maxLength={COMPANY_NAME_MAX + 20}
            onChange={(e) => setValue(e.target.value)}
            disabled={!canEditSettings || profileLoading || saving}
            className="bg-muted"
          />
          {dirty && error && <p className="text-xs text-red-400">{t(error)}</p>}
          {!canEditSettings && (
            <p className="text-xs text-muted-foreground">{t('adminOnlyHint')}</p>
          )}
        </div>
        {canEditSettings && (
          <Button
            onClick={handleSave}
            disabled={saving || !dirty || Boolean(error)}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            {saving ? t('saving') : t('save')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
