'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Mail, MailCheck, MessageCircle, Plus, Send, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface AllowEntry {
  email: string;
  note: string | null;
  created_at: string;
  used_at: string | null;
}

/** The invite the operator sends to an approved email (WhatsApp, email or copied). */
export function inviteMessage(origin: string, email: string): string {
  const signup = `${origin}/signup?email=${encodeURIComponent(email)}`
  return [
    'Hi! You are invited to try Legalright CRM, the WhatsApp CRM for your business.',
    '',
    `1. Open this link: ${signup}`,
    `2. Sign up with this email: ${email}`,
    '3. Open the confirmation email we send you and tap the link.',
    '',
    `After that you can log in any time at ${origin}/login`,
  ].join('\n')
}

/**
 * Operator controls for who may create a new company account: the
 * approved-email list (invite-only sign-up, migration 060) and the trial
 * length new accounts get (migration 064). English only, like the rest
 * of the Platform page.
 */
export function SignupControls() {
  const [entries, setEntries] = useState<AllowEntry[] | null>(null);
  const [inviteOnly, setInviteOnly] = useState(true);
  const [trialDays, setTrialDays] = useState('');
  const [savedTrial, setSavedTrial] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [listRes, settingsRes] = await Promise.all([
      fetch('/api/platform/allowlist', { cache: 'no-store' }),
      fetch('/api/platform/settings', { cache: 'no-store' }),
    ]);
    const list = await listRes.json().catch(() => ({}));
    const settings = await settingsRes.json().catch(() => ({}));
    setEntries(listRes.ok ? list.entries ?? [] : []);
    if (settingsRes.ok) {
      setInviteOnly(settings.inviteOnly !== false);
      const days = settings.defaultTrialDays == null ? '' : String(settings.defaultTrialDays);
      setTrialDays(days);
      setSavedTrial(days);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function approve() {
    setBusy(true);
    try {
      const res = await fetch('/api/platform/allowlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not approve the email.');
      toast.success(`${email.trim().toLowerCase()} can now sign up.`);
      setEmail('');
      setNote('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not approve the email.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(entry: AllowEntry) {
    const res = await fetch('/api/platform/allowlist', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: entry.email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.error || 'Could not remove the email.');
      return;
    }
    toast.success(`Removed ${entry.email}.`);
    await load();
  }

  async function saveTrial() {
    const trimmed = trialDays.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    setBusy(true);
    try {
      const res = await fetch('/api/platform/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultTrialDays: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not save.');
      setSavedTrial(trimmed);
      toast.success(value === null ? 'New accounts have no end date.' : `New accounts get a ${value}-day trial.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-foreground">
          <ShieldCheck className="size-4 text-primary" />
          New sign-ups
        </h2>
        <Badge variant={inviteOnly ? 'default' : 'outline'}>
          {inviteOnly ? 'Invitation only' : 'Open to anyone'}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Only the emails below can create a new company account. Staff invited by an existing customer
        join that customer&apos;s company and don&apos;t need to be listed.
      </p>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="approve-email" className="text-xs">Customer email</Label>
          <Input
            id="approve-email"
            type="email"
            value={email}
            placeholder="owner@company.com"
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && email.trim() && void approve()}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="approve-note" className="text-xs">Note (optional)</Label>
          <Input
            id="approve-note"
            value={note}
            maxLength={200}
            placeholder="Company name, plan…"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <Button onClick={() => void approve()} disabled={busy || !email.trim()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          Approve
        </Button>
      </div>

      {entries === null ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No approved emails yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {entries.map((e) => (
            <li key={e.email} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <MailCheck className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{e.email}</span>
              {e.note && <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">· {e.note}</span>}
              <Badge variant={e.used_at ? 'secondary' : 'outline'} className="ml-auto shrink-0">
                {e.used_at ? `Signed up ${new Date(e.used_at).toLocaleDateString()}` : 'Not signed up yet'}
              </Badge>
              {!e.used_at && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium text-foreground hover:bg-muted"
                    aria-label={`Send the invite to ${e.email}`}
                  >
                    <Send className="size-3.5" />
                    Send invite
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    <DropdownMenuItem
                      onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(inviteMessage(window.location.origin, e.email))}`, '_blank', 'noopener')}
                    >
                      <MessageCircle className="size-4" />
                      Send on WhatsApp
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        const subject = encodeURIComponent('Your invitation to Legalright CRM')
                        const body = encodeURIComponent(inviteMessage(window.location.origin, e.email))
                        window.location.href = `mailto:${encodeURIComponent(e.email)}?subject=${subject}&body=${body}`
                      }}
                    >
                      <Mail className="size-4" />
                      Send by email
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(inviteMessage(window.location.origin, e.email))
                          .then(() => toast.success('Invite copied. Paste it anywhere.'))
                          .catch(() => toast.error('Could not copy.'))
                      }
                    >
                      <Copy className="size-4" />
                      Copy invite message
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <button
                type="button"
                onClick={() => void remove(e)}
                aria-label={`Remove ${e.email}`}
                title="Remove approval"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
        <div className="space-y-1">
          <Label htmlFor="trial-days" className="text-xs">Free trial for new accounts (days)</Label>
          <Input
            id="trial-days"
            type="number"
            min={1}
            max={365}
            value={trialDays}
            placeholder="No end date"
            onChange={(e) => setTrialDays(e.target.value)}
            className="w-40"
          />
        </div>
        <Button variant="outline" onClick={() => void saveTrial()} disabled={busy || trialDays.trim() === savedTrial}>
          Save
        </Button>
        <p className="basis-full text-xs text-muted-foreground">
          New accounts pause automatically when the trial ends. Leave empty for no end date. Existing
          accounts aren&apos;t changed; set their date below.
        </p>
      </div>
    </section>
  );
}
