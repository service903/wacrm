'use client';

import { useState } from 'react';
import { CalendarClock, Loader2, Pause, Play } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { daysLeft, graceOf, type AccessState } from '@/lib/auth/account-access';
import { cn } from '@/lib/utils';

/** YYYY-MM-DD in India time, for the date input. */
function toDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export function AccessBadge({ state, accessUntil }: { state: AccessState; accessUntil: string | null }) {
  if (state === 'paused') {
    return <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300">Paused</Badge>;
  }
  if (state === 'expired') {
    return <Badge className="border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300">Access ended</Badge>;
  }
  const grace = state === 'active' ? graceOf(accessUntil) : null;
  if (grace) {
    return (
      <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300">
        Unpaid · pauses in {grace.daysLeft} day{grace.daysLeft === 1 ? '' : 's'}
      </Badge>
    );
  }
  if (accessUntil) {
    const left = daysLeft(accessUntil);
    return (
      <Badge
        variant="outline"
        className={cn(left !== null && left <= 7 && 'border-amber-500/40 text-amber-700 dark:text-amber-300')}
      >
        Until {new Date(accessUntil).toLocaleDateString()}
        {left !== null && ` · ${left} day${left === 1 ? '' : 's'} left`}
      </Badge>
    );
  }
  return <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Active</Badge>;
}

/**
 * Pause / resume and the access end date for one customer account
 * (migration 064). `onChanged` reloads the list.
 */
export function AccountAccessControls({
  accountId,
  accountName,
  state,
  accessUntil,
  billingPlan = 'starter',
  onChanged,
}: {
  accountId: string;
  accountName: string;
  state: AccessState;
  accessUntil: string | null;
  billingPlan?: 'starter' | 'growth';
  onChanged: () => Promise<void> | void;
}) {
  const [date, setDate] = useState(toDateInput(accessUntil));
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not update the account.');
      toast.success(success);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the account.');
    } finally {
      setBusy(false);
    }
  }

  const paused = state === 'paused';
  const savedDate = toDateInput(accessUntil);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={`Plan for ${accountName}`}
        className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground dark:bg-input/30"
        value={billingPlan}
        disabled={busy}
        onChange={(e) =>
          void send({ plan: e.target.value }, `${accountName} is on ${e.target.value === 'growth' ? 'Growth' : 'Starter'} now.`)
        }
      >
        <option value="starter">Starter plan</option>
        <option value="growth">Growth plan</option>
      </select>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() =>
          void send(
            { action: paused ? 'resume' : 'pause' },
            paused ? `${accountName} is active again.` : `${accountName} is paused.`,
          )
        }
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : paused ? (
          <Play className="size-4" />
        ) : (
          <Pause className="size-4" />
        )}
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <div className="flex items-center gap-1">
        <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="h-8 w-40"
          aria-label={`Access until for ${accountName}`}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !date || date === savedDate}
          onClick={() => void send({ accessUntil: date }, `${accountName} has access until ${date}.`)}
        >
          Set date
        </Button>
        {accessUntil && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setDate('');
              void send({ accessUntil: null }, `${accountName} has no end date now.`);
            }}
          >
            No end date
          </Button>
        )}
      </div>
    </div>
  );
}
