'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { confirmationMatches } from '@/lib/accounts/delete-account';

/**
 * Owner-only "danger zone": permanently delete the company account with
 * all its data, files and team logins. Requires typing the company name.
 */
export function DeleteAccountCard() {
  const t = useTranslations('Settings.deleteAccount');
  const { isOwner, account, signOut } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  if (!isOwner || !account) return null;
  const accountName = account.name;
  const matches = confirmationMatches(typed, accountName);

  async function handleDelete() {
    if (!matches) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: typed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('failed'));
      toast.success(t('deleted'));
      await signOut().catch(() => undefined);
      router.replace('/login');
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
      setDeleting(false);
    }
  }

  return (
    <>
      <Card className="border-red-500/30">
        <CardContent className="flex flex-col gap-4 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="flex items-center gap-2 font-medium text-red-400">
              <AlertTriangle className="size-4" />
              {t('title')}
            </p>
            <p className="text-sm text-muted-foreground">{t('description')}</p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              setTyped('');
              setOpen(true);
            }}
            className="shrink-0 border-red-500/40 bg-red-500/10 text-red-300 hover:border-red-500/60 hover:bg-red-500/20 hover:text-red-200"
          >
            <Trash2 className="size-4" />
            {t('button')}
          </Button>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(v) => !deleting && setOpen(v)}>
        <DialogContent className="border-border bg-popover sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t('dialogTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('dialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t('itemData')}</li>
            <li>{t('itemFiles')}</li>
            <li>{t('itemLogins')}</li>
            <li>{t('itemWhatsapp')}</li>
          </ul>
          <div className="space-y-2">
            <Label htmlFor="delete-account-confirm" className="text-muted-foreground">
              {t.rich('confirmLabel', {
                name: accountName,
                strong: (chunks) => <span className="font-semibold text-foreground">{chunks}</span>,
              })}
            </Label>
            <Input
              id="delete-account-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              disabled={deleting}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={deleting}>
              {t('cancel')}
            </Button>
            <Button
              onClick={handleDelete}
              disabled={!matches || deleting}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              {t('confirmButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
