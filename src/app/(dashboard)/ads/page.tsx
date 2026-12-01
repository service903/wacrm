"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Megaphone, MessageSquare } from "lucide-react";
import { useTranslations } from "next-intl";

import { conversationHref } from "@/lib/notifications/browser-notify";
import type { AdSummary, RecentAdLead } from "@/lib/ads/summary";
import { cn } from "@/lib/utils";

import { formatPhoneDisplay } from "@/lib/phone/format";
const RANGES = [7, 30, 90, 365] as const;

interface LeadsResponse {
  days: number;
  totalLeads: number;
  ads: AdSummary[];
  recent: RecentAdLead[];
}

/** Only http(s) links become clickable. */
function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Click-to-WhatsApp ad leads: which Facebook / Instagram ads brought
 * customers into WhatsApp, and who they were.
 */
export default function AdLeadsPage() {
  const t = useTranslations("AdLeads");
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [data, setData] = useState<LeadsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/ads/leads?days=${days}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setError(body.error ?? t("loadError"));
          setData({ days, totalLeads: 0, ads: [], recent: [] });
          return;
        }
        setError(null);
        setData(body as LeadsResponse);
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [days, t]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex shrink-0 rounded-lg border border-border bg-card p-0.5">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setData(null);
                setDays(d);
              }}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm",
                days === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("lastDays", { days: d })}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {data === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : data.ads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <Megaphone className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm text-muted-foreground">{t("totalLeads")}</p>
              <p className="mt-1 text-3xl font-semibold text-foreground">{data.totalLeads}</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm text-muted-foreground">{t("adsWithLeads")}</p>
              <p className="mt-1 text-3xl font-semibold text-foreground">{data.ads.length}</p>
            </div>
          </div>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">{t("byAd")}</h2>
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.ads.map((ad) => {
                const href = safeUrl(ad.sourceUrl);
                return (
                  <li key={ad.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-foreground [overflow-wrap:anywhere]">{ad.label}</p>
                      <p className="text-xs text-muted-foreground">
                        {ad.sourceType === "post" ? t("post") : t("ad")}
                        {ad.sourceId ? ` · ${ad.sourceId}` : ""} ·{" "}
                        {t("lastLead", { date: new Date(ad.lastAt).toLocaleDateString() })}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-lg font-semibold text-foreground">{ad.leads}</p>
                      <p className="text-[11px] text-muted-foreground">{t("leads", { count: ad.leads })}</p>
                    </div>
                    {href && (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
                      >
                        {t("viewAd")}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">{t("recentLeads")}</h2>
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.recent.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground [overflow-wrap:anywhere]">
                      {l.name || formatPhoneDisplay(l.phone) || t("unknownContact")}
                    </p>
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {l.ad} · {new Date(l.at).toLocaleString()}
                    </p>
                  </div>
                  {l.conversationId && (
                    <Link
                      href={conversationHref(l.conversationId)}
                      className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {t("openChat")}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
