'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { NoSearchResults, SearchInput } from '@/components/ui/search-input';
import { confirmationMatches } from '@/lib/accounts/delete-account';
import { filterBySearch } from '@/lib/search/match';
import type { PlatformAccountRow } from '@/app/api/platform/accounts/route';
import { SignupControls } from '@/components/platform/signup-controls';
import { BillingControls } from '@/components/platform/billing-controls';
import { DemoModeControl } from '@/components/platform/demo-mode-control';
import { AccessBadge, AccountAccessControls } from '@/components/platform/account-access-controls';
import { AccountFeatureControls, PlanFeaturesControls } from '@/components/platform/plan-features-controls';
import { NewsLibraryControls } from '@/components/platform/news-library-controls';
import { FeedbackResults } from '@/components/platform/feedback-results';

/**
 * Operator page: who may sign up, and every customer account on this
 * Legalright CRM - pause / resume it, set its access end date, or
 * permanently delete it (e.g. when a customer leaves).
 * Only for emails listed in PLATFORM_ADMIN_EMAILS; everyone else gets a
 * "not found" message. Operator-facing, so English only.
 */
export default function PlatformPage() {
  const [accounts, setAccounts] = useState<PlatformAccountRow[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<PlatformAccountRow | null>(null);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/platform/accounts', { cache: 'no-store' });
    if (res.status === 404) {
      setForbidden(true);
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.error || 'Could not load accounts.');
      setAccounts([]);
      return;
    }
    setAccounts(data.accounts ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(
    () =>
      filterBySearch(accounts ?? [], search, (a) => [a.name, a.ownerName, a.ownerEmail]),
    [accounts, search],
  );

  async function handleDelete() {
    if (!target || !confirmationMatches(typed, target.name)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/platform/accounts/${target.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: typed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not delete the account.');
      const warn = Array.isArray(data.warnings) && data.warnings.length > 0;
      toast.success(
        `Deleted "${target.name}": ${data.deletedUsers} login(s), ${data.deletedFiles} file(s).` +
          (warn ? ' Some items need a manual check - see the server log.' : ''),
      );
      setTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the account.');
    } finally {
      setDeleting(false);
    }
  }

  if (forbidden) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
        Page not found.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
          <Building2 className="size-5 text-primary" />
          Customer accounts
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every company using Chatzi. Only platform operators can see this page.
        </p>
      </div>

      <SignupControls />

      <FeedbackResults />

      <BillingControls onChanged={() => void load()} />

      <PlanFeaturesControls />

      <NewsLibraryControls />

      {accounts === null ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
      ) : (
        <>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search by company, owner or email…"
          />
          {visible.length === 0 ? (
            <NoSearchResults query={search} />
          ) : (
            <ul className="space-y-2">
              {visible.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-2">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground [overflow-wrap:anywhere]">
                      {a.name}
                      {a.isYours && <Badge variant="secondary">Your account</Badge>}
                      {!a.isYours && <AccessBadge state={a.access} accessUntil={a.accessUntil} />}
                      {a.demoMode ? (
                        <Badge variant="secondary">Demo mode</Badge>
                      ) : (
                        <Badge variant={a.whatsappConnected ? 'default' : 'outline'}>
                          {a.whatsappConnected ? 'WhatsApp connected' : 'WhatsApp not connected'}
                        </Badge>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      Owner: {a.ownerName || '-'} · {a.ownerEmail || '-'} · {a.members}{' '}
                      member{a.members === 1 ? '' : 's'} · since{' '}
                      {new Date(a.createdAt).toLocaleDateString()}
                    </p>
                    {!a.isYours && (
                      <AccountAccessControls
                        accountId={a.id}
                        accountName={a.name}
                        state={a.access}
                        accessUntil={a.accessUntil}
                        billingPlan={a.billingPlan}
                        onChanged={load}
                      />
                    )}
                    {!a.isYours && (
                      <DemoModeControl
                        accountId={a.id}
                        accountName={a.name}
                        demoMode={a.demoMode}
                        whatsappConnected={a.whatsappConnected}
                        onChanged={load}
                      />
                    )}
                    {!a.isYours && (
                      <AccountFeatureControls
                        accountId={a.id}
                        accountName={a.name}
                        overrides={a.featureOverrides ?? {}}
                        onChanged={load}
                      />
                    )}
                  </div>
                  {!a.isYours && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setTyped('');
                        setTarget(a);
                      }}
                      className="shrink-0 border-red-500/40 bg-red-500/10 text-red-300 hover:border-red-500/60 hover:bg-red-500/20 hover:text-red-200"
                    >
                      <Trash2 className="size-4" />
                      Delete
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <Dialog open={target !== null} onOpenChange={(v) => !v && !deleting && setTarget(null)}>
        <DialogContent className="border-border bg-popover sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              Delete &ldquo;{target?.name}&rdquo;?
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This permanently deletes the company&apos;s contacts, chats, broadcasts, automations,
              files and settings, and the logins of all {target?.members} member(s). It can&apos;t
              be undone. Their WhatsApp number stays registered with Meta.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="platform-delete-confirm" className="text-muted-foreground">
              Type <span className="font-semibold text-foreground">{target?.name}</span> to confirm
            </Label>
            <Input
              id="platform-delete-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              disabled={deleting}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button
              onClick={handleDelete}
              disabled={!target || !confirmationMatches(typed, target.name) || deleting}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
