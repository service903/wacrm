'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, ChevronDown, Download, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { downloadExport } from '@/lib/export/download';
import { DEFAULT_TALLY_LEDGERS, type TallyLedgerNames } from '@/lib/invoices/tally';
import { cn } from '@/lib/utils';

const STORAGE_KEY = 'tally-export-ledgers';
const LEDGER_KEYS = ['sales', 'cgst', 'sgst', 'igst', 'receipt', 'customerGroup'] as const;

function loadLedgers(): TallyLedgerNames {
  if (typeof window === 'undefined') return DEFAULT_TALLY_LEDGERS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<TallyLedgerNames>;
    return { ...DEFAULT_TALLY_LEDGERS, ...saved };
  } catch {
    return DEFAULT_TALLY_LEDGERS;
  }
}

/** The previous calendar month in India, as YYYY-MM-DD. */
function lastMonth(): { from: string; to: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const [y, m] = today.split('-').map(Number);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(days).padStart(2, '0')}` };
}

export function TallyExportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('Invoices.tally');
  const [range, setRange] = useState(lastMonth);
  const [ledgers, setLedgers] = useState<TallyLedgerNames>(loadLedgers);
  const [accounts, setAccounts] = useState(true);
  const [showLedgers, setShowLedgers] = useState(false);
  const [busy, setBusy] = useState<'masters' | 'vouchers' | null>(null);

  const setLedger = (key: keyof TallyLedgerNames, value: string) => {
    setLedgers((prev) => {
      const next = { ...prev, [key]: value };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Private browsing: the names just are not remembered.
      }
      return next;
    });
  };

  async function download(kind: 'masters' | 'vouchers') {
    if (!range.from || !range.to || range.from > range.to) {
      toast.error(t('badRange'));
      return;
    }
    setBusy(kind);
    try {
      const p = new URLSearchParams({ kind, from: range.from, to: range.to, accounts: accounts ? '1' : '0' });
      for (const key of LEDGER_KEYS) p.set(key, ledgers[key]);
      await downloadExport(`/api/invoices/tally?${p.toString()}`, `tally-${kind}.xml`);
      toast.success(t('downloaded'));
    } catch (err) {
      toast.error(t('failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tally-from">{t('from')}</Label>
              <Input
                id="tally-from"
                type="date"
                value={range.from}
                onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tally-to">{t('to')}</Label>
              <Input
                id="tally-to"
                type="date"
                value={range.to}
                onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              />
            </div>
          </div>

          <div className="rounded-lg border border-border">
            <button
              type="button"
              onClick={() => setShowLedgers((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium text-foreground"
              aria-expanded={showLedgers}
            >
              {t('ledgersTitle')}
              <ChevronDown className={cn('h-4 w-4 transition-transform', showLedgers && 'rotate-180')} />
            </button>
            {showLedgers && (
              <div className="space-y-3 border-t border-border p-3">
                <p className="text-xs text-muted-foreground">{t('ledgersHint')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {LEDGER_KEYS.map((key) => (
                    <div key={key} className="space-y-1">
                      <Label htmlFor={`tally-${key}`} className="text-xs">
                        {t(`ledger.${key}`)}
                      </Label>
                      <Input
                        id={`tally-${key}`}
                        value={ledgers[key]}
                        maxLength={100}
                        onChange={(e) => setLedger(key, e.target.value)}
                        placeholder={DEFAULT_TALLY_LEDGERS[key]}
                        className="h-8"
                      />
                    </div>
                  ))}
                </div>
                <label className="flex items-start gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={accounts}
                    onChange={(e) => setAccounts(e.target.checked)}
                    className="mt-0.5"
                  />
                  {t('createLedgers')}
                </label>
              </div>
            )}
          </div>

          <ol className="space-y-3">
            <li className="space-y-2">
              <p className="font-medium text-foreground">{t('step1Title')}</p>
              <p className="text-xs text-muted-foreground">{t('step1Body')}</p>
              <Button variant="outline" onClick={() => download('masters')} disabled={busy !== null}>
                {busy === 'masters' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                {t('downloadMasters')}
              </Button>
            </li>
            <li className="space-y-2">
              <p className="font-medium text-foreground">{t('step2Title')}</p>
              <p className="text-xs text-muted-foreground">{t('step2Body')}</p>
              <Button onClick={() => download('vouchers')} disabled={busy !== null}>
                {busy === 'vouchers' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                {t('downloadVouchers')}
              </Button>
            </li>
          </ol>

          <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{t('onceWarning')}</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
