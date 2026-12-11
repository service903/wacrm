"use client";

import { useEffect, useState } from "react";
import { Loader2, Send, Sparkles, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { SUMMARY_TEMPLATE_BODY, SUMMARY_TEMPLATE_NAME, summaryTemplatePayload } from "@/lib/summary/summary-template";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Settings {
  enabled: boolean;
  phones: string[];
  send_hour: number;
  template_name: string | null;
  template_language: string | null;
  last_sent_on: string | null;
  last_error: string | null;
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 5);

function hourLabel(h: number) {
  const suffix = h < 12 ? "am" : "pm";
  const n = h % 12 === 0 ? 12 : h % 12;
  return `${n}:00 ${suffix}`;
}

/** The preview: the template body with today's figures filled in. */
function fill(values: string[]) {
  return SUMMARY_TEMPLATE_BODY.replace(/\{\{(\d+)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? "");
}

/** Settings > Daily summary (migration 090). */
export function DailySummarySettings() {
  const t = useTranslations("DailySummary");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<Settings | null>(null);
  const [phonesText, setPhonesText] = useState("");
  const [preview, setPreview] = useState<string[]>([]);
  const [crmUrl, setCrmUrl] = useState<string | null>(null);
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string }[]>([]);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "create" | null>(null);

  const loadTemplates = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setTemplates((data ?? []) as { name: string; language: string; status: string }[]);
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/summary/settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) return setFailed(d.error ?? t("loadError"));
        setS(d.settings);
        setPhonesText((d.settings.phones ?? []).join("\n"));
        setPreview(d.preview ?? []);
        setCrmUrl(d.crmUrl ?? null);
      })
      .catch(() => !cancelled && setFailed(t("loadError")));
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canEdit) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">{t("adminOnly")}</CardContent>
      </Card>
    );
  }

  async function save(): Promise<boolean> {
    if (!s) return false;
    setBusy("save");
    try {
      const res = await fetch("/api/summary/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, phones: phonesText }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return false;
      }
      setS(d.settings);
      setPhonesText(d.settings.phones.join("\n"));
      toast.success(t("saved"));
      return true;
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    if (!(await save())) return;
    setBusy("test");
    try {
      const res = await fetch("/api/summary/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("testError"));
      else toast.success(t("testSent"));
    } finally {
      setBusy(null);
    }
  }

  async function createTemplate() {
    if (!crmUrl || !crmUrl.startsWith("https://")) return void toast.error(t("noSiteUrl"));
    setBusy("create");
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(summaryTemplatePayload(crmUrl, t("buttonText"))),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(d.error ?? t("createError"));
      toast.success(t("created"));
      await loadTemplates();
    } finally {
      setBusy(null);
    }
  }

  const approved = templates.filter((x) => x.status === "APPROVED");
  const suggested = templates.find((x) => x.name === SUMMARY_TEMPLATE_NAME);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sun className="size-5 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {failed ? (
          <p className="text-sm text-destructive">{failed}</p>
        ) : !s ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_minmax(0,340px)]">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                  <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
                </div>
                <Switch checked={s.enabled} onCheckedChange={(v) => setS({ ...s, enabled: v })} aria-label={t("enabled")} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ds-phones" className="text-xs">{t("phones")}</Label>
                <Textarea
                  id="ds-phones"
                  value={phonesText}
                  onChange={(e) => setPhonesText(e.target.value)}
                  placeholder={"+91 98765 43210"}
                  className="min-h-[76px] font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">{t("phonesHint")}</p>
              </div>

              <div className="space-y-1.5 sm:max-w-xs">
                <Label htmlFor="ds-hour" className="text-xs">{t("time")}</Label>
                <select id="ds-hour" className={SELECT_CLASS} value={s.send_hour} onChange={(e) => setS({ ...s, send_hour: Number(e.target.value) })}>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>{hourLabel(h)}</option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{t("timeHint")}</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ds-template" className="text-xs">{t("template")}</Label>
                <select
                  id="ds-template"
                  className={SELECT_CLASS}
                  value={s.template_name ? `${s.template_name}|${s.template_language ?? ""}` : ""}
                  onChange={(e) => {
                    const [name, lang] = e.target.value ? e.target.value.split("|") : ["", ""];
                    setS({ ...s, template_name: name || null, template_language: lang || null });
                  }}
                >
                  <option value="">{t("noTemplate")}</option>
                  {approved.map((x) => (
                    <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>
                      {x.name} ({x.language})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{t("templateHint")}</p>
                {!suggested ? (
                  <Button variant="outline" size="sm" onClick={createTemplate} disabled={busy !== null}>
                    {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                    {t("createTemplate")}
                  </Button>
                ) : suggested.status !== "APPROVED" ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: SUMMARY_TEMPLATE_NAME })}</p>
                ) : null}
              </div>

              {s.last_error && <p className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">{t("lastError", { error: s.last_error })}</p>}
              {!s.last_error && s.last_sent_on && <p className="text-xs text-muted-foreground">{t("lastSent", { date: s.last_sent_on })}</p>}

              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void save()} disabled={busy !== null}>
                  {busy === "save" && <Loader2 className="size-4 animate-spin" />}
                  {t("save")}
                </Button>
                <Button variant="outline" onClick={test} disabled={busy !== null || !phonesText.trim()}>
                  {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  {t("test")}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{t("previewTitle")}</p>
              <div className="rounded-xl bg-[#e7ddd3] p-3 dark:bg-[#0b141a]">
                <div className="whitespace-pre-line rounded-lg rounded-tl-none bg-white p-3 text-[13px] leading-snug text-[#111b21] shadow-sm dark:bg-[#202c33] dark:text-[#e9edef]">
                  {fill(preview)}
                  <div className="mt-2 border-t border-black/10 pt-2 text-center text-[13px] font-medium text-[#027eb5] dark:border-white/10 dark:text-[#53bdeb]">
                    {t("buttonText")}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">{t("previewHint")}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
