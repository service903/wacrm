"use client";

import { useEffect, useState } from "react";
import { Loader2, Sparkles, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import {
  ISSUE_BUTTON_TEXT,
  REVIEW_SERVICE_TEMPLATE_BODY,
  REVIEW_SERVICE_TEMPLATE_NAME,
  REVIEW_TEMPLATE_BODY,
  REVIEW_TEMPLATE_NAME,
  reviewTemplatePayload,
} from "@/lib/reviews/review-template";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Settings {
  enabled: boolean;
  review_url: string | null;
  delay_hours: number;
  remind: boolean;
  template_name: string | null;
  template_language: string | null;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

interface Recent {
  id: string;
  status: "queued" | "sent" | "failed" | "skipped";
  due_at: string;
  sent_at: string | null;
  clicked_at: string | null;
  issue_at: string | null;
  reminded_at?: string | null;
  error: string | null;
  created_at: string;
  contact: { name: string | null; phone: string | null } | null;
}

/**
 * Settings > Invoices > Google reviews (migration 088). After an invoice
 * is paid, every customer is asked the same way: a review, or a private
 * "Something wasn't right".
 */
export function ReviewSettings({ activity = true }: { activity?: boolean } = {}) {
  const t = useTranslations("Reviews");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<Settings | null>(null);
  const [stats, setStats] = useState({ sent: 0, clicked: 0, issues: 0, queued: 0 });
  const [recent, setRecent] = useState<Recent[]>([]);
  const [reviewBase, setReviewBase] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [failed, setFailed] = useState("");
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState<"plain" | "service" | null>(null);

  const loadTemplates = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setTemplates((data ?? []) as TemplateOption[]);
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/reviews/settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) {
          setFailed(d.error ?? t("loadError"));
          return;
        }
        setS(d.settings);
        setStats(d.stats);
        setRecent(d.recent ?? []);
        setReviewBase(d.reviewBase ?? null);
      })
      .catch(() => !cancelled && setFailed(t("loadError")));
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canEdit) return null;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));
  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === REVIEW_TEMPLATE_NAME);
  const serviceTpl = templates.find((tp) => tp.name === REVIEW_SERVICE_TEMPLATE_NAME);
  const tplValue = s?.template_name ? `${s.template_name}|${s.template_language ?? ""}` : "";

  async function save() {
    if (!s) return;
    setSaving(true);
    try {
      const res = await fetch("/api/reviews/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setS(d.settings);
      toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  }

  async function createTemplate(withService = false) {
    if (!reviewBase || !reviewBase.startsWith("https://")) {
      toast.error(t("noSiteUrl"));
      return;
    }
    setCreating(withService ? "service" : "plain");
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reviewTemplatePayload(reviewBase, t("buttonText"), withService)),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("createError"));
        return;
      }
      toast.success(t("created"));
      await loadTemplates();
    } finally {
      setCreating(null);
    }
  }

  const stateOf = (r: Recent) =>
    r.issue_at ? "issue" : r.clicked_at ? "clicked" : r.status;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Star className="size-5 text-primary" />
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
          <>
            {activity && (<>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: t("statAsked"), value: stats.sent },
                { label: t("statClicked"), value: stats.clicked },
                { label: t("statIssues"), value: stats.issues },
              ].map((x) => (
                <div key={x.label} className="rounded-lg border border-border p-3 text-center">
                  <p className="text-xl font-semibold text-foreground">{x.value}</p>
                  <p className="text-xs text-muted-foreground">{x.label}</p>
                </div>
              ))}
            </div>
            <p className="-mt-3 text-xs text-muted-foreground">{t("statsHint")}</p>
            </>)}

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
              </div>
              <Switch checked={s.enabled} onCheckedChange={(v) => set("enabled", v)} aria-label={t("enabled")} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rv-url" className="text-xs">{t("url")}</Label>
              <Input
                id="rv-url"
                value={s.review_url ?? ""}
                onChange={(e) => set("review_url", e.target.value || null)}
                placeholder="https://g.page/r/..../review"
              />
              <p className="text-xs text-muted-foreground">{t("urlHint")}</p>
            </div>

            <div className="space-y-1.5 sm:max-w-xs">
              <Label htmlFor="rv-delay" className="text-xs">{t("delay")}</Label>
              <Input
                id="rv-delay"
                type="number"
                min={0}
                max={168}
                value={s.delay_hours}
                onChange={(e) => set("delay_hours", Math.max(0, Math.min(168, Number(e.target.value) || 0)))}
              />
              <p className="text-xs text-muted-foreground">{t("delayHint")}</p>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("remind")}</p>
                <p className="text-xs text-muted-foreground">{t("remindHint")}</p>
              </div>
              <Switch checked={s.remind} onCheckedChange={(v) => set("remind", v)} aria-label={t("remind")} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rv-template" className="text-xs">{t("template")}</Label>
              <select
                id="rv-template"
                className={SELECT_CLASS}
                value={tplValue}
                onChange={(e) => {
                  const [name, lang] = e.target.value ? e.target.value.split("|") : [null, null];
                  setS((p) => (p ? { ...p, template_name: name || null, template_language: lang || null } : p));
                }}
              >
                <option value="">{t("noTemplate")}</option>
                {approved.map((tp) => (
                  <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>
                    {tp.name} ({tp.language})
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{t("templateHint")}</p>
              {!suggested ? (
                <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
                  <p className="text-xs text-muted-foreground">{t("suggestIntro")}</p>
                  <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">
                    {REVIEW_TEMPLATE_BODY}
                    {"\n"}[{ISSUE_BUTTON_TEXT}] [{t("buttonText")}]
                  </p>
                  <Button variant="outline" size="sm" onClick={() => createTemplate()} disabled={creating !== null}>
                    {creating === "plain" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                    {t("createTemplate")}
                  </Button>
                </div>
              ) : suggested.status !== "APPROVED" ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: REVIEW_TEMPLATE_NAME })}</p>
              ) : null}
              <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
                <p className="text-xs font-medium text-foreground">{t("serviceTitle")}</p>
                <p className="text-xs text-muted-foreground">{t("serviceIntro")}</p>
                {!serviceTpl ? (
                  <>
                    <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">
                      {REVIEW_SERVICE_TEMPLATE_BODY}
                      {"\n"}[{ISSUE_BUTTON_TEXT}] [{t("buttonText")}]
                    </p>
                    <Button variant="outline" size="sm" onClick={() => createTemplate(true)} disabled={creating !== null}>
                      {creating === "service" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                      {t("createServiceTemplate")}
                    </Button>
                  </>
                ) : serviceTpl.status !== "APPROVED" ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: REVIEW_SERVICE_TEMPLATE_NAME })}</p>
                ) : (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">{t("serviceReady")}</p>
                )}
              </div>
            </div>

            <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">{t("policy")}</p>

            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>

            {activity && recent.length > 0 && (
              <section className="space-y-2 border-t border-border pt-4">
                <p className="text-sm font-medium text-foreground">{t("recentTitle")}</p>
                <ul className="space-y-1.5">
                  {recent.map((r) => {
                    const st = stateOf(r);
                    return (
                      <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 font-medium",
                            st === "clicked" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                            st === "issue" && "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                            st === "failed" && "bg-destructive/10 text-destructive",
                            (st === "sent" || st === "queued" || st === "skipped") && "bg-muted text-muted-foreground",
                          )}
                        >
                          {t(`state.${st}`)}
                        </span>
                        <span className="text-foreground">{r.contact?.name || r.contact?.phone || "-"}</span>
                        <span className="text-muted-foreground">{new Date(r.sent_at ?? r.due_at).toLocaleString()}</span>
                        {r.reminded_at && <span className="text-muted-foreground">· {t("reminded")}</span>}
                        {r.error && <span className="w-full text-muted-foreground">{r.error}</span>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
