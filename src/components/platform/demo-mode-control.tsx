'use client';

import { useState } from 'react';
import { Loader2, MonitorPlay } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

/**
 * Platform page: switch a demo company's pretend WhatsApp on or off.
 * Only offered when the account has no real number connected.
 */
export function DemoModeControl({
  accountId,
  accountName,
  demoMode,
  whatsappConnected,
  onChanged,
}: {
  accountId: string;
  accountName: string;
  demoMode: boolean;
  whatsappConnected: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  // A real number is connected: demo mode is not for this account.
  if (whatsappConnected && !demoMode) return null;

  const toggle = async () => {
    const on = !demoMode;
    if (
      on &&
      !window.confirm(
        `Turn on demo mode for "${accountName}"?\n\nIt gets a pretend WhatsApp number. Messages sent from it show as sent in the CRM but never reach WhatsApp. Use it only for demo companies.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demo: on }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'Could not change demo mode.');
        return;
      }
      toast.success(on ? 'Demo mode is on.' : 'Demo mode is off.');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button size="sm" variant="outline" onClick={toggle} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <MonitorPlay className="size-4" />}
        {demoMode ? 'Turn off demo mode' : 'Turn on demo mode'}
      </Button>
      <span className="text-muted-foreground">
        {demoMode
          ? 'Pretend WhatsApp: sends show as sent but never reach WhatsApp.'
          : 'For demo companies: a pretend WhatsApp so sending works on camera.'}
      </span>
    </div>
  );
}
