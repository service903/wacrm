"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { loadSdk } from "@/components/settings/connect-whatsapp-card";
import { useCan } from "@/hooks/use-can";

interface PageRow {
  id: string;
  pageId: string;
  name: string | null;
  subscribed: boolean;
  lastLeadAt: string | null;
  lastError: string | null;
}

interface LeadAdsInfo {
  enabled: boolean;
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  scopes: string[];
  pages: PageRow[];
}

/** Facebook's "f" mark (lucide no longer ships brand icons). */
function Facebook({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07Z" />
    </svg>
  );
}

type LoginResult = { authResponse?: { accessToken?: string; code?: string } | null };

/**
 * Settings > Facebook Lead Ads. One Facebook login connects every Page
 * the customer manages; each new instant-form lead then becomes a CRM
 * contact tagged "Facebook lead".
 */
export function FacebookLeadsSettings() {
  const t = useTranslations("FacebookLeads");
  const canEdit = useCan("edit-settings");
  const [info, setInfo] = useState<LeadAdsInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/facebook/lead-ads", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? t("loadError"));
      setInfo({ enabled: false, appId: null, configId: null, graphVersion: "v21.0", scopes: [], pages: [] });
      return;
    }
    setInfo(data as LeadAdsInfo);
  }, [t]);

  useEffect(() => {
    if (canEdit) void load();
  }, [canEdit, load]);

  const connect = async () => {
    if (!info?.appId) return;
    setBusy("connect");
    try {
      const FB = await loadSdk(info.appId, info.graphVersion).catch(() => null);
      if (!FB) {
        toast.error(t("sdkError"));
        return;
      }
      const result = await new Promise<LoginResult>((resolve) => {
        const options: Record<string, unknown> = info.configId
          ? { config_id: info.configId }
          : { scope: info.scopes.join(","), return_scopes: true, auth_type: "rerequest" };
        FB.login((res) => resolve(res as LoginResult), options);
      });
      const auth = result.authResponse;
      if (!auth?.accessToken && !auth?.code) {
        toast.info(t("cancelled"));
        return;
      }
      const res = await fetch("/api/facebook/lead-ads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(auth.code ? { code: auth.code } : { accessToken: auth.accessToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("connectError"));
        return;
      }
      const results = (data.results ?? []) as Array<{ name: string; ok: boolean }>;
      const okCount = results.filter((r) => r.ok).length;
      if (okCount === results.length) toast.success(t("connected", { count: okCount }));
      else toast.warning(t("partlyConnected", { ok: okCount, total: results.length }));
      setInfo((prev) => (prev ? { ...prev, pages: data.pages ?? prev.pages } : prev));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (id: string) => {
    setBusy(id);
    try {
      const res = await fetch("/api/facebook/lead-ads", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("disconnectError"));
        return;
      }
      toast.success(t("disconnected"));
      setInfo((prev) => (prev ? { ...prev, pages: data.pages ?? [] } : prev));
    } finally {
      setBusy(null);
    }
  };

  if (!canEdit) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">{t("adminOnly")}</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Facebook className="size-4 text-[#1877F2]" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {info === null ? (
            <Loader2 className="size-5 animate-spin text-primary" />
          ) : !info.enabled ? (
            <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
              {t("notConfigured")}
            </p>
          ) : (
            <>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                <li>{t("how1")}</li>
                <li>{t("how2")}</li>
                <li>{t("how3")}</li>
              </ul>
              <Button onClick={() => void connect()} disabled={busy !== null}>
                {busy === "connect" ? <Loader2 className="size-4 animate-spin" /> : <Facebook className="size-4" />}
                {info.pages.length > 0 ? t("connectMore") : t("connect")}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {info && info.enabled && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("pagesTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            {info.pages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noPages")}</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {info.pages.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-foreground [overflow-wrap:anywhere]">{p.name ?? p.pageId}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.lastLeadAt
                          ? t("lastLead", { date: new Date(p.lastLeadAt).toLocaleString() })
                          : t("noLeadsYet")}
                      </p>
                      {p.lastError && (
                        <p className="mt-1 flex items-start gap-1 text-xs text-destructive [overflow-wrap:anywhere]">
                          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                          {p.lastError}
                        </p>
                      )}
                    </div>
                    {p.subscribed ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="size-3 text-emerald-600" />
                        {t("receiving")}
                      </Badge>
                    ) : (
                      <Badge variant="destructive">{t("notReceiving")}</Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void disconnect(p.id)}
                      disabled={busy !== null}
                      aria-label={t("disconnect")}
                    >
                      {busy === p.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <a
              href="https://developers.facebook.com/tools/lead-ads-testing"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              {t("testTool")}
              <ExternalLink className="size-3" />
            </a>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
