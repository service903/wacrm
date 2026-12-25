'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Loader2 } from 'lucide-react';

import { isOptOutTagName } from '@/lib/broadcast-audience';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import { percent, sumColumns } from '@/lib/marketing/results';

const WHATSAPP = ['sent_count', 'delivered_count', 'read_count', 'replied_count', 'failed_count'] as const;
const EMAIL = ['sent_count', 'delivered_count', 'opened_count', 'clicked_count', 'bounced_count'] as const;

type Row = { id: string; name: string } & Record<string, number | string>;

interface Data {
  broadcasts: Row[];
  emails: Row[];
  runs: { success: number; partial: number; failed: number };
  optedOut: number;
  unsubscribed: number;
}

export default function MarketingResultsPage() {
  const t = useTranslations('Broadcasts.results');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const db = createClient();
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const [broadcasts, emails] = await Promise.all([
        fetchAllPages<Row>((from, to) =>
          db
            .from('broadcasts')
            .select(`id, name, ${WHATSAPP.join(', ')}`)
            .neq('status', 'draft')
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to)
            .returns<Row[]>(),
        ),
        fetchAllPages<Row>((from, to) =>
          db
            .from('email_campaigns')
            .select(`id, name, ${EMAIL.join(', ')}`)
            .gt('sent_count', 0)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to)
            .returns<Row[]>(),
        ),
      ]);
      const runCount = async (status: string) =>
        (
          await db
            .from('automation_logs')
            .select('id', { count: 'exact', head: true })
            .eq('status', status)
            .gte('created_at', since)
        ).count ?? 0;
      const [success, partial, failedRuns, tags, unsubscribes] = await Promise.all([
        runCount('success'),
        runCount('partial'),
        runCount('failed'),
        db.from('tags').select('id, name'),
        db.from('email_unsubscribes').select('email', { count: 'exact', head: true }),
      ]);
      const optOutIds = ((tags.data ?? []) as { id: string; name: string }[])
        .filter((tag) => isOptOutTagName(tag.name))
        .map((tag) => tag.id);
      let optedOut = 0;
      if (optOutIds.length > 0) {
        const tagged = await fetchAllPages<{ contact_id: string }>((from, to) =>
          db.from('contact_tags').select('contact_id').in('tag_id', optOutIds).order('id').range(from, to),
        );
        optedOut = new Set(tagged.map((r) => r.contact_id)).size;
      }
      if (cancelled) return;
      setData({
        broadcasts,
        emails,
        runs: { success, partial, failed: failedRuns },
        optedOut,
        unsubscribed: unsubscribes.count ?? 0,
      });
    }
    load().catch((err) => {
      console.error('[marketing results] failed:', err);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [days]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/broadcasts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            {t('back')}
          </Link>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <select
          value={days}
          onChange={(e) => {
            setData(null);
            setFailed(false);
            setDays(Number(e.target.value));
          }}
          className="h-9 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary"
        >
          {[30, 90, 365].map((d) => (
            <option key={d} value={d}>
              {t('lastDays', { days: d })}
            </option>
          ))}
        </select>
      </div>

      {failed ? (
        <p className="text-sm text-muted-foreground">{t('failed')}</p>
      ) : !data ? (
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      ) : (
        <>
          <Section title={t('whatsapp')} rows={data.broadcasts} columns={WHATSAPP} empty={t('noBroadcasts')} />
          <Section title={t('email')} rows={data.emails} columns={EMAIL} empty={t('noEmails')} />
          <div>
            <h2 className="mb-2 text-base font-semibold text-foreground">{t('automations')}</h2>
            <div className="grid grid-cols-3 gap-3">
              <Stat label={t('runsSuccess')} value={data.runs.success} />
              <Stat label={t('runsPartial')} value={data.runs.partial} />
              <Stat label={t('runsFailed')} value={data.runs.failed} />
            </div>
          </div>
          <div>
            <h2 className="mb-2 text-base font-semibold text-foreground">{t('optOuts')}</h2>
            <div className="grid grid-cols-2 gap-3">
              <Stat label={t('optedOut')} value={data.optedOut} />
              <Stat label={t('unsubscribed')} value={data.unsubscribed} />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t('optOutHint')}</p>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, share }: { label: string; value: number; share?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card/50 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
      {share && <p className="text-xs text-muted-foreground">{share}</p>}
    </div>
  );
}

/** Totals, then one line per send. Shares are of what was sent. */
function Section({
  title,
  rows,
  columns,
  empty,
}: {
  title: string;
  rows: Row[];
  columns: readonly string[];
  empty: string;
}) {
  const t = useTranslations('Broadcasts.results');
  const totals = sumColumns(rows, columns);
  return (
    <div>
      <h2 className="mb-2 text-base font-semibold text-foreground">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {columns.map((c) => (
              <Stat
                key={c}
                label={t(`columns.${c}`)}
                value={totals[c]}
                share={c === 'sent_count' ? undefined : percent(totals[c], totals.sent_count)}
              />
            ))}
          </div>
          <div className="mt-3 overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{t('name')}</th>
                  {columns.map((c) => (
                    <th key={c} className="px-3 py-2 text-right font-medium">
                      {t(`columns.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 20).map((row) => (
                  <tr key={row.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2 text-foreground">{row.name}</td>
                    {columns.map((c) => (
                      <td key={c} className="px-3 py-2 text-right text-muted-foreground">
                        {Number(row[c] ?? 0)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
