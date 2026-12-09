"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, Mail, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";

import { CampaignStatusBadge, type CampaignStatus } from "./campaign-status";

interface CampaignListRow {
  id: string;
  name: string;
  subject: string;
  status: CampaignStatus;
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  total_count: number;
  sent_count: number;
  failed_count: number;
  opened_count: number;
  clicked_count: number;
  created_at: string;
  updated_at: string;
}

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function rate(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "–";
}

export function CampaignList() {
  const t = useTranslations("EmailMarketing");
  const router = useRouter();
  const canEdit = useCan("send-messages");
  const [rows, setRows] = useState<CampaignListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/email/campaigns", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { campaigns: CampaignListRow[] };
      setRows(data.campaigns);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setCreating(true);
    try {
      const res = await fetch("/api/email/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.push(`/email-marketing/${data.campaign.id}`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t("saveFailed"));
      setCreating(false);
    }
  }

  const dateFor = (r: CampaignListRow) =>
    r.status === "sent" || r.status === "cancelled"
      ? when(r.finished_at ?? r.started_at)
      : r.status === "scheduled" || r.status === "sending"
        ? when(r.scheduled_at ?? r.started_at)
        : when(r.updated_at);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={create} disabled={!canEdit || creating}>
          {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {t("newCampaign")}
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-16 text-center">
          <Mail className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t("emptyDesc")}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("col.campaign")}</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">{t("col.status")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">{t("col.sent")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">{t("col.opened")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">{t("col.clicked")}</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">{t("col.date")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <Link href={`/email-marketing/${r.id}`} className="block">
                      <span className="font-medium text-foreground">{r.name || r.subject || t("untitled")}</span>
                      {r.name && r.subject && <span className="block truncate text-xs text-muted-foreground">{r.subject}</span>}
                      <span className="mt-1 inline-block sm:hidden">
                        <CampaignStatusBadge status={r.status} />
                      </span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <CampaignStatusBadge status={r.status} />
                  </td>
                  <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">
                    {r.total_count ? `${r.sent_count.toLocaleString()} / ${r.total_count.toLocaleString()}` : "–"}
                  </td>
                  <td className="hidden px-4 py-3 text-right tabular-nums lg:table-cell">{rate(r.opened_count, r.sent_count)}</td>
                  <td className="hidden px-4 py-3 text-right tabular-nums lg:table-cell">{rate(r.clicked_count, r.sent_count)}</td>
                  <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{dateFor(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
