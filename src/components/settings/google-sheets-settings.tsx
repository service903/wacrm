"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, FileCode, Loader2, ReceiptText, RefreshCw, Sheet, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";
import {
  SHEET_EVENTS,
  SHEET_TABS,
  buildAppsScript,
  generateSheetKey,
  type SheetEvent,
} from "@/lib/integrations/google-sheets";

const DOC_EVENTS: SheetEvent[] = ["invoice.updated", "quotation.updated"];

interface SheetRow {
  id: string;
  label: string;
  events: string[];
  isActive: boolean;
  lastDeliveryAt: string | null;
  failureCount: number;
  createdAt: string;
}

/**
 * Settings > Google Sheets. The customer pastes a generated Apps Script
 * into their own sheet, deploys it as a web app and pastes the URL back;
 * new contacts, form answers, ad leads and messages then arrive as rows.
 */
export function GoogleSheetsSettings() {
  const t = useTranslations("GoogleSheets");
  const canEdit = useCan("edit-settings");
  const [sheets, setSheets] = useState<SheetRow[] | null>(null);
  // One key per visit; the script shown below embeds it.
  const [key] = useState(() => generateSheetKey());
  const script = useMemo(() => buildAppsScript(key), [key]);
  const [copied, setCopied] = useState(false);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<Set<SheetEvent>>(
    () =>
      new Set<SheetEvent>(["contact.created", "form.submitted", "ad.lead", "invoice.updated", "quotation.updated"]),
  );
  const [busy, setBusy] = useState<string | null>(null);
  // The connected sheet whose updated script was just copied: its
  // update steps stay open until the page is left.
  const [updating, setUpdating] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/integrations/google-sheets", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    setSheets(res.ok ? (data.sheets ?? []) : []);
  }, []);

  useEffect(() => {
    if (canEdit) void load();
  }, [canEdit, load]);

  const copyScript = async () => {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      toast.success(t("scriptCopied"));
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  const connect = async () => {
    setBusy("connect");
    try {
      const res = await fetch("/api/integrations/google-sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, key, events: [...events] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("connectError"));
        return;
      }
      if (data.testDelivered) toast.success(t("connectedWithTest"));
      else toast.warning(t("connectedNoTest"));
      setUrl("");
      await load();
    } finally {
      setBusy(null);
    }
  };

  const test = async (id: string) => {
    setBusy(id);
    try {
      const res = await fetch("/api/integrations/google-sheets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.testDelivered) toast.success(t("testSent"));
      else toast.error(t("testFailed"));
      await load();
    } finally {
      setBusy(null);
    }
  };

  // An older sheet: start sending invoices and quotations too, then copy
  // the updated script (version 4 knows how to save them).
  const addDocuments = async (id: string) => {
    setBusy(`docs:${id}`);
    try {
      const res = await fetch("/api/integrations/google-sheets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, addEvents: DOC_EVENTS }),
      });
      if (!res.ok) {
        toast.error(t("addDocsFailed"));
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
    await copyUpdatedScript(id);
  };

  // Copy the latest script for a sheet that is already connected. It
  // keeps that sheet's key, so the CRM connection stays as it is.
  const copyUpdatedScript = async (id: string) => {
    setBusy(`script:${id}`);
    try {
      const res = await fetch(`/api/integrations/google-sheets?script=${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.script !== "string") {
        toast.error(t("updateFailed"));
        return;
      }
      await navigator.clipboard.writeText(data.script);
      setUpdating(id);
      toast.success(t("updateCopied"));
    } catch {
      toast.error(t("copyFailed"));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    setBusy(id);
    try {
      const res = await fetch("/api/integrations/google-sheets", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) toast.error(t("removeError"));
      await load();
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
            <Sheet className="size-4 text-emerald-600" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Step n={1} title={t("step1Title")}>
            <a
              href="https://sheets.new"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
            >
              {t("step1Link")}
              <ExternalLink className="size-3" />
            </a>
          </Step>

          <Step n={2} title={t("step2Title")}>
            <p className="text-sm text-muted-foreground">{t("step2Body")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void copyScript()}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? t("copied") : t("copyScript")}
              </Button>
              <span className="text-xs text-muted-foreground">{t("scriptKeyNote")}</span>
            </div>
            <pre className="max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2 text-[11px] leading-snug text-muted-foreground">
              {script.split("\n").slice(0, 14).join("\n")}
              {"\n…"}
            </pre>
          </Step>

          <Step n={3} title={t("step3Title")}>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{t("step3a")}</li>
              <li>{t("step3b")}</li>
              <li>{t("step3c")}</li>
              <li>{t("step3d")}</li>
            </ol>
          </Step>

          <Step n={4} title={t("step4Title")}>
            <div className="space-y-1">
              <Label htmlFor="sheet-url" className="text-xs">
                {t("urlLabel")}
              </Label>
              <Input
                id="sheet-url"
                value={url}
                placeholder="https://script.google.com/macros/s/…/exec"
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-foreground">{t("whatToSend")}</p>
              {SHEET_EVENTS.map((ev) => (
                <label key={ev} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    checked={events.has(ev)}
                    onChange={(e) => {
                      const next = new Set(events);
                      if (e.target.checked) next.add(ev);
                      else next.delete(ev);
                      setEvents(next);
                    }}
                  />
                  <span>
                    <span className="text-foreground">{t(`events.${ev.replace(".", "_")}`)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {ev === "form.submitted" ? t("formTabs") : t("tabName", { tab: SHEET_TABS[ev] })}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <Button onClick={() => void connect()} disabled={busy !== null || !url.trim() || events.size === 0}>
              {busy === "connect" && <Loader2 className="size-4 animate-spin" />}
              {t("connect")}
            </Button>
          </Step>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("connectedTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          {sheets === null ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : sheets.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noneYet")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {sheets.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      <span className="[overflow-wrap:anywhere]">{s.label}</span>
                      {s.isActive ? (
                        s.failureCount > 0 ? (
                          <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">
                            {t("hasErrors", { count: s.failureCount })}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                            {t("working")}
                          </Badge>
                        )
                      ) : (
                        <Badge variant="outline" className="border-red-500/40 text-red-700 dark:text-red-300">
                          {t("stopped")}
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {s.events.map((e) => (SHEET_TABS as Record<string, string>)[e] ?? e).join(" · ")}
                      {s.lastDeliveryAt &&
                        ` · ${t("lastRow", { date: new Date(s.lastDeliveryAt).toLocaleString() })}`}
                    </p>
                  </div>
                  {!DOC_EVENTS.every((e) => s.events.includes(e)) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void addDocuments(s.id)}
                    >
                      {busy === `docs:${s.id}` ? <Loader2 className="size-4 animate-spin" /> : <ReceiptText className="size-4" />}
                      {t("addDocs")}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void copyUpdatedScript(s.id)}
                  >
                    {busy === `script:${s.id}` ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <FileCode className="size-4" />
                    )}
                    {t("copyUpdated")}
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void test(s.id)}>
                    {busy === s.id ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                    {t("sendTest")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void remove(s.id)}
                    aria-label={t("remove")}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  {updating === s.id && (
                    <div className="w-full rounded-md border border-border bg-muted/40 p-3">
                      <p className="text-sm font-medium text-foreground">{t("updateTitle")}</p>
                      <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                        <li>{t("update1")}</li>
                        <li>{t("update2")}</li>
                        <li>{t("update3")}</li>
                        <li>{t("update4")}</li>
                        <li>{t("update5")}</li>
                      </ol>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {children}
      </div>
    </div>
  );
}
