'use client';

import { useCallback, useEffect, useState } from 'react';
import { Layers, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

interface PlansData {
  features: { key: string; label: string }[];
  plans: string[];
  planFeatures: Record<string, Record<string, boolean>>;
  planMaxUsers: Record<string, number>;
}

const PLAN_LABEL: Record<string, string> = { starter: 'Starter', growth: 'Growth' };

/**
 * Operator card: which features each plan has, and how many users.
 * A switch saves at once. Inbox, contacts and tags are always on.
 */
export function PlanFeaturesControls() {
  const [data, setData] = useState<PlansData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/platform/plans', { cache: 'no-store' });
    const d = await res.json().catch(() => null);
    if (res.ok && d) setData(d);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(body: Record<string, unknown>, key: string) {
    setBusy(key);
    try {
      const res = await fetch('/api/platform/plans', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || 'Could not save.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <div className="flex h-24 items-center justify-center rounded-xl border border-border bg-card">
        <Loader2 className="size-5 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="flex items-center gap-2 font-medium text-foreground">
          <Layers className="size-4 text-primary" />
          Plans and features
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          What each plan includes. A feature that is off disappears from the customer&apos;s menu and its pages
          are blocked. Inbox, contacts and tags are always on. Change one customer below with their own switches.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 pr-4 font-medium">Feature</th>
              {data.plans.map((p) => (
                <th key={p} className="w-28 py-2 text-center font-medium">
                  {PLAN_LABEL[p] ?? p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.features.map((f) => (
              <tr key={f.key} className="border-t border-border">
                <td className="py-2 pr-4 text-foreground">{f.label}</td>
                {data.plans.map((p) => {
                  const on = data.planFeatures[p]?.[f.key] !== false;
                  const k = `${p}:${f.key}`;
                  return (
                    <td key={p} className="py-2 text-center">
                      {busy === k ? (
                        <Loader2 className="mx-auto size-4 animate-spin text-primary" />
                      ) : (
                        <Switch
                          aria-label={`${f.label} on ${PLAN_LABEL[p] ?? p}`}
                          checked={on}
                          onCheckedChange={(v) => void save({ plan: p, feature: f.key, enabled: v }, k)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-t border-border">
              <td className="py-2 pr-4 text-foreground">Most users (new invitations stop at this number)</td>
              {data.plans.map((p) => (
                <td key={p} className="py-2 text-center">
                  <Input
                    aria-label={`Most users on ${PLAN_LABEL[p] ?? p}`}
                    className="mx-auto h-8 w-20 text-center"
                    inputMode="numeric"
                    defaultValue={String(data.planMaxUsers[p] ?? '')}
                    disabled={busy === `${p}:users`}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (n !== data.planMaxUsers[p]) void save({ plan: p, maxUsers: n }, `${p}:users`);
                    }}
                  />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Per customer: each feature follows the plan, or is forced on or off. */
export function AccountFeatureControls({
  accountId,
  accountName,
  overrides,
  onChanged,
}: {
  accountId: string;
  accountName: string;
  overrides: Record<string, boolean>;
  onChanged: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [features, setFeatures] = useState<{ key: string; label: string }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const changed = Object.keys(overrides).length;

  useEffect(() => {
    if (!open || features) return;
    fetch('/api/platform/plans', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setFeatures(d.features ?? []))
      .catch(() => setFeatures([]));
  }, [open, features]);

  async function set(feature: string, value: boolean | null) {
    setBusy(feature);
    try {
      const res = await fetch(`/api/platform/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature, value }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || 'Could not save.');
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="text-primary underline-offset-2 hover:underline"
      >
        {open ? 'Hide features' : `Features${changed ? ` (${changed} changed from plan)` : ''}`}
      </button>
      {open && (
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {features === null ? (
            <Loader2 className="size-4 animate-spin text-primary" />
          ) : (
            features.map((f) => {
              const v = overrides[f.key];
              const value = v === true ? 'on' : v === false ? 'off' : 'plan';
              return (
                <label key={f.key} className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1">
                  <span className="truncate text-foreground">{f.label}</span>
                  <select
                    aria-label={`${f.label} for ${accountName}`}
                    className="h-7 rounded-md border border-input bg-transparent px-1 text-xs text-foreground dark:bg-input/30"
                    value={value}
                    disabled={busy === f.key}
                    onChange={(e) =>
                      void set(f.key, e.target.value === 'on' ? true : e.target.value === 'off' ? false : null)
                    }
                  >
                    <option value="plan">Plan default</option>
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </select>
                </label>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
