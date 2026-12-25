"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { SELECT_CLASS } from "@/components/school/student-dialog";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import {
  buildReport,
  periodStart,
  winRate,
  type Period,
  type ReportDeal,
  type Row,
} from "@/lib/deals/insights";
import { createClient } from "@/lib/supabase/client";

const PERIODS: Period[] = ["month", "quarter", "year", "all"];
const PAGE = 1000;

/** Won and lost deals by salesperson, lead source and reason. */
export function WonLostReport({ pipelineId }: { pipelineId: string }) {
  const t = useTranslations("Insights");
  const { accountId, defaultCurrency } = useAuth();
  const [period, setPeriod] = useState<Period>("month");
  const [all, setAll] = useState(false);
  const [deals, setDeals] = useState<ReportDeal[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
      setDeals(null);
      setFailed(false);
      const db = createClient();
      const rows: ReportDeal[] = [];
      // The database answers at most 1000 rows at a time.
      for (let from = 0; ; from += PAGE) {
        let query = db
          .from("deals")
          .select("status, value, assigned_to, source, lost_reason, closed_at, updated_at")
          .eq("account_id", accountId)
          .in("status", ["won", "lost"]);
        if (!all) query = query.eq("pipeline_id", pipelineId);
        const { data, error } = await query.order("id").range(from, from + PAGE - 1);
        if (cancelled) return;
        if (error) {
          setFailed(true);
          return;
        }
        rows.push(...((data ?? []) as ReportDeal[]));
        if ((data ?? []).length < PAGE) break;
      }
      const { data: people } = await db.from("profiles").select("id, full_name, email").eq("account_id", accountId);
      if (cancelled) return;
      setNames(new Map((people ?? []).map((p) => [p.id as string, (p.full_name || p.email || "") as string])));
      setDeals(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, pipelineId, all]);

  const report = useMemo(
    () => (deals ? buildReport(deals, periodStart(period, new Date())) : null),
    [deals, period],
  );
  const money = (n: number) => formatCurrency(n, defaultCurrency);
  const rate = report ? winRate(report.total) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select
          aria-label={t("period")}
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
          className={`${SELECT_CLASS} w-auto`}
        >
          {PERIODS.map((p) => (
            <option key={p} value={p}>{t(`periods.${p}`)}</option>
          ))}
        </select>
        <select
          aria-label={t("scope")}
          value={all ? "all" : "one"}
          onChange={(e) => setAll(e.target.value === "all")}
          className={`${SELECT_CLASS} w-auto`}
        >
          <option value="one">{t("thisPipeline")}</option>
          <option value="all">{t("allPipelines")}</option>
        </select>
      </div>

      {failed ? (
        <p className="text-sm text-muted-foreground">{t("loadError")}</p>
      ) : !report ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted/50" />
      ) : report.total.won + report.total.lost === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          {t("nothingClosed")}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label={t("won")} value={String(report.total.won)} note={money(report.total.wonValue)} />
            <Stat label={t("lost")} value={String(report.total.lost)} note={money(report.total.lostValue)} />
            <Stat label={t("winRate")} value={rate === null ? "" : `${rate}%`} note={t("winRateNote")} />
          </div>
          <Table title={t("bySalesperson")} head={t("salesperson")} rows={report.bySalesperson} money={money}
            label={(key) => names.get(key) || t("unassigned")} />
          <Table title={t("bySource")} head={t("source")} rows={report.bySource} money={money}
            label={(key) => (key ? t(`sources.${key}`) : t("notSet"))} />
          {report.byReason.length > 0 && (
            <Table title={t("byReason")} head={t("reason")} rows={report.byReason} money={money} lostOnly
              label={(key) => (key ? t(`reasons.${key}`) : t("notSet"))} />
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border border-border bg-card/60 p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

function Table({
  title,
  head,
  rows,
  label,
  money,
  lostOnly = false,
}: {
  title: string;
  head: string;
  rows: Row[];
  label: (key: string) => string;
  money: (n: number) => string;
  lostOnly?: boolean;
}) {
  const t = useTranslations("Insights");
  const columns = lostOnly ? [t("lost"), t("lostValue")] : [t("won"), t("wonValue"), t("lost"), t("winRate")];
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card/60 p-4">
      <h3 className="mb-2 text-sm font-semibold text-foreground">{title}</h3>
      <table className="w-full min-w-[420px] text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 font-medium">{head}</th>
            {columns.map((c) => (
              <th key={c} className="py-1 text-right font-medium">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const rate = winRate(r);
            const cells = lostOnly
              ? [r.lost, money(r.lostValue)]
              : [r.won, money(r.wonValue), r.lost, rate === null ? "" : `${rate}%`];
            return (
              <tr key={r.key} className="border-t border-border/50">
                <td className="py-1.5 text-foreground">{label(r.key)}</td>
                {cells.map((c, i) => (
                  <td key={i} className="py-1.5 text-right tabular-nums text-foreground">{c}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
