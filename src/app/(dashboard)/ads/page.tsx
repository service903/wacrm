"use client";

import { QuickChatButton } from "@/components/quick-chat/quick-chat";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, Loader2, Megaphone, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";

import type { AdSummary, RecentAdLead } from "@/lib/ads/summary";
import { cn } from "@/lib/utils";

import { formatPhoneDisplay } from "@/lib/phone/format";
const RANGES = [7, 30, 90, 365] as const;

interface FormLead {
  id: string;
  contactId: string | null;
  page: string | null;
  form: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  fields: Array<{ label: string; value: string }>;
  at: string;
}

interface FormLeadsResponse {
  total: number;
  forms: Array<{ name: string; count: number }>;
  leads: FormLead[];
}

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
  const [formLeads, setFormLeads] = useState<FormLeadsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/facebook/leads?days=${days}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { total: 0, forms: [], leads: [] }))
      .then((body: FormLeadsResponse) => !cancelled && setFormLeads(body))
      .catch(() => !cancelled && setFormLeads({ total: 0, forms: [], leads: [] }));
    return () => {
      cancelled = true;
    };
  }, [days]);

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
                setFormLeads(null);
                setDays(d);
              }}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm sm:px-3",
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
      ) : data.ads.length === 0 && (formLeads?.total ?? 0) === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <Megaphone className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <>
          {formLeads && formLeads.total > 0 && <FormLeadsSection data={formLeads} t={t} />}

          {data.ads.length > 0 && (
          <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                      <p className="text-xs text-muted-foreground">{t("leads", { count: ad.leads })}</p>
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
                    <QuickChatButton
                      variant="text"
                      className="shrink-0"
                      target={{ conversationId: l.conversationId, phone: l.phone, name: l.name }}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
          </>
          )}
        </>
      )}
    </div>
  );
}

function FormLeadsSection({
  data,
  t,
}: {
  data: FormLeadsResponse;
  t: ReturnType<typeof useTranslations<"AdLeads">>;
}) {
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">{t("formLeads")}</p>
          <p className="mt-1 text-3xl font-semibold text-foreground">{data.total}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">{t("topForm")}</p>
          <p className="mt-1 truncate text-lg font-semibold text-foreground">
            {data.forms[0] ? `${data.forms[0].name} (${data.forms[0].count})` : "-"}
          </p>
        </div>
      </div>
      <h2 className="text-sm font-semibold text-foreground">{t("formLeadsTitle")}</h2>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {data.leads.slice(0, 100).map((l) => (
          <li key={l.id} className="px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground [overflow-wrap:anywhere]">
                  {l.name || formatPhoneDisplay(l.phone) || l.email || t("unknownContact")}
                </p>
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  <FileText className="mr-1 inline h-3 w-3" />
                  {[l.form, l.page].filter(Boolean).join(" · ")} · {new Date(l.at).toLocaleString()}
                </p>
              </div>
              {l.contactId && (
                <QuickChatButton
                  variant="text"
                  className="shrink-0"
                  target={{ contactId: l.contactId, phone: l.phone, name: l.name }}
                />
              )}
              {l.contactId && (
                <Link
                  href={`/contacts?open=${encodeURIComponent(l.contactId)}`}
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
                >
                  <UserRound className="h-3.5 w-3.5" />
                  {t("openContact")}
                </Link>
              )}
            </div>
            {l.fields.length > 0 && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {t("answers", { count: l.fields.length })}
                </summary>
                <dl className="mt-1 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
                  {l.fields.map((f, i) => (
                    <div key={i} className="contents">
                      <dt className="text-muted-foreground [overflow-wrap:anywhere]">{f.label}</dt>
                      <dd className="text-foreground [overflow-wrap:anywhere]">{f.value || "-"}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
