'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, IndianRupee, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatAmount } from '@/lib/invoices/gst';

interface Payment {
  id: string;
  account_id: string | null;
  account_name: string;
  plan: 'starter' | 'growth';
  months: number;
  amount: number;
  utr: string;
  paid_on: string;
  status: 'pending' | 'approved' | 'rejected';
  note: string;
  review_note: string;
  period_end: string | null;
  reviewed_at: string | null;
  created_at: string;
}

function fmt(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00+05:30` : iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

/**
 * Platform page: the monthly price and UPI ID customers pay to, and the
 * payments customers have reported, to check against the bank or UPI
 * app and approve (migration 072).
 */
export function BillingControls({ onChanged }: { onChanged?: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [price, setPrice] = useState('');
  const [priceGrowth, setPriceGrowth] = useState('');
  const [upiId, setUpiId] = useState('');
  const [payee, setPayee] = useState('');
  const [pending, setPending] = useState<Payment[]>([]);
  const [recent, setRecent] = useState<Payment[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/platform/billing', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? 'Could not load billing.');
      setLoaded(true);
      return;
    }
    setPrice(data.price ? String(data.price / 100) : '');
    setPriceGrowth(data.priceGrowth ? String(data.priceGrowth / 100) : '');
    setUpiId(data.upiId ?? '');
    setPayee(data.payee ?? '');
    setPending(data.pending ?? []);
    setRecent(data.recent ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/platform/billing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          price: price.trim() ? Number(price) : null,
          priceGrowth: priceGrowth.trim() ? Number(priceGrowth) : null,
          upiId,
          payee,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? 'Could not save.');
      else toast.success(price.trim() ? 'Billing saved.' : 'Billing switched off.');
    } finally {
      setSaving(false);
    }
  };

  const review = async (p: Payment, action: 'approve' | 'reject') => {
    let note = '';
    if (action === 'reject') {
      const answer = window.prompt('Why is it not confirmed? The customer sees this note.', 'Payment not found. Please check the UTR.');
      if (answer === null) return;
      note = answer;
    } else if (
      !window.confirm(
        `Approve ₹${formatAmount(p.amount)} from ${p.account_name || 'this account'} (UTR ${p.utr})? Only approve after you see this payment in your bank or UPI app.`,
      )
    ) {
      return;
    }
    setBusyId(p.id);
    try {
      const res = await fetch(`/api/platform/billing/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'Could not update the payment.');
        return;
      }
      toast.success(action === 'approve' ? `Approved. Paid until ${fmt(data.accessUntil)}.` : 'Marked not confirmed.');
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IndianRupee className="size-4 text-primary" />
          CRM billing
        </CardTitle>
        <CardDescription>
          Customers pay the monthly fee by UPI on their Billing page and send the UPI reference. Check it in your bank
          or UPI app, then approve it here: their plan moves forward by the months paid. Paying for 12 months costs
          10 (2 months free). Choose Starter or Growth for each customer in the list below. 7 days after the plan
          ends without payment, the account pauses.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!loaded ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bill-price" className="text-xs">Starter, per month (₹, what the customer pays)</Label>
                <Input
                  id="bill-price"
                  inputMode="decimal"
                  placeholder="Empty = billing off"
                  value={price}
                  onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bill-price-growth" className="text-xs">Growth, per month (₹, what the customer pays)</Label>
                <Input
                  id="bill-price-growth"
                  inputMode="decimal"
                  placeholder="e.g. 2359"
                  value={priceGrowth}
                  onChange={(e) => setPriceGrowth(e.target.value.replace(/[^\d.]/g, ''))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bill-upi" className="text-xs">UPI ID customers pay to</Label>
                <Input id="bill-upi" placeholder="name@okhdfcbank" value={upiId} onChange={(e) => setUpiId(e.target.value.trim())} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bill-payee" className="text-xs">Name shown in UPI app</Label>
                <Input id="bill-payee" maxLength={60} placeholder="Legalright" value={payee} onChange={(e) => setPayee(e.target.value)} />
              </div>
            </div>
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save billing
            </Button>

            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">
                Payments to check {pending.length > 0 && <Badge className="ml-1">{pending.length}</Badge>}
              </p>
              {pending.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing waiting.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                  {pending.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      <div className="min-w-0 flex-1 basis-64">
                        <p className="font-medium text-foreground">
                          {p.account_name || 'Deleted account'} · {p.plan === 'growth' ? 'Growth' : 'Starter'} · ₹
                          {formatAmount(p.amount)} for {p.months} month
                          {p.months === 1 ? '' : 's'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          UTR {p.utr} · paid on {fmt(p.paid_on)} · sent {fmt(p.created_at)}
                        </p>
                      </div>
                      {busyId === p.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void review(p, 'approve')} disabled={!p.account_id}>
                            <Check className="size-4" />
                            Approve
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => void review(p, 'reject')}>
                            <X className="size-4" />
                            Not found
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {recent.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">Recently checked</p>
                <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                  {recent.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      <span className="text-foreground">{p.account_name || 'Deleted account'}</span>
                      <span className="text-muted-foreground">₹{formatAmount(p.amount)}</span>
                      <span className="text-xs text-muted-foreground">UTR {p.utr}</span>
                      <span className="ml-auto text-xs">
                        {p.status === 'approved' ? (
                          <span className="text-emerald-700 dark:text-emerald-400">Approved, until {fmt(p.period_end)}</span>
                        ) : (
                          <span className="text-destructive">Not found</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
