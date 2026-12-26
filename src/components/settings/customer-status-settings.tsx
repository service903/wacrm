"use client";

import { useEffect, useState } from "react";
import { Loader2, MessageCircleQuestion, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { STATUS_TEMPLATE_BODY, STATUS_TEMPLATE_NAME, statusTemplatePayload } from "@/lib/deals/status-template";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Settings {
  bot_enabled: boolean;
  keywords: string[];
  updates_enabled: boolean;
  template_name: string | null;
  template_language: string | null;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

interface StageRow {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
  customer_label: string | null;
  notify_customer: boolean;
}

interface Recent {
  id: string;
  created_at: string;
  outcome: "sent" | "skipped" | "failed" | null;
  error: string | null;
  deal: { title: string } | null;
  stage: { name: string; customer_label: string | null } | null;
}

/**
 * Settings > Deals > Customer updates (migration 086). Customers send
 * "status" on WhatsApp to see their deals, and get a message when a deal
 * reaches a stage marked "Tell the customer".
 */
export function CustomerStatusSettings() {
  const t = useTranslations("CustomerStatus");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<Settings | null>(null);
  const [keywords, setKeywords] = useState("status");
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [pipelines, setPipelines] = useState<{ id: string; name: string }[]>([]);
  const [stages, setStages] = useState<StageRow[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [failed, setFailed] = useState("");
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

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
    fetch("/api/deals/status-settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) {
          setFailed(d.error ?? t("loadError"));
          return;
        }
        setS(d.settings);
        setKeywords((d.settings.keywords as string[]).join(", "));
        setRecent(d.recent ?? []);
      })
      .catch(() => !cancelled && setFailed(t("loadError")));
    const db = createClient();
    void Promise.all([
      db.from("pipelines").select("id, name").order("created_at"),
      db.from("pipeline_stages").select("id, pipeline_id, name, position, color, customer_label, notify_customer").order("position"),
    ]).then(([p, st]) => {
      if (cancelled) return;
      setPipelines((p.data ?? []) as { id: string; name: string }[]);
      setStages((st.data ?? []) as StageRow[]);
    });
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canEdit) return null;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));
  const setStage = (id: string, patch: Partial<StageRow>) =>
    setStages((list) => list.map((st) => (st.id === id ? { ...st, ...patch } : st)));
  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === STATUS_TEMPLATE_NAME);
  const tplValue = s?.template_name ? `${s.template_name}|${s.template_language ?? ""}` : "";

  async function save() {
    if (!s) return;
    setSaving(true);
    try {
      const res = await fetch("/api/deals/status-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, keywords }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setS(d.settings);
      setKeywords((d.settings.keywords as string[]).join(", "));
      // The stages: what the customer sees, and which ones send an update.
      const db = createClient();
      const results = await Promise.all(
        stages.map((st) =>
          db
            .from("pipeline_stages")
            .update({ customer_label: st.customer_label?.trim() || null, notify_customer: st.notify_customer })
            .eq("id", st.id),
        ),
      );
      if (results.some((r) => r.error)) {
        toast.error(t("stagesError"));
        return;
      }
      toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  }

  async function createTemplate() {
    setCreating(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(statusTemplatePayload()),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("createError"));
        return;
      }
      toast.success(t("created"));
      await loadTemplates();
    } finally {
      setCreating(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageCircleQuestion className="size-5 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {failed ? (
          <p className="text-sm text-destructive">{failed}</p>
        ) : !s ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            {/* 1. The keyword reply */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("botEnabled")}</p>
                  <p className="text-xs text-muted-foreground">{t("botHint")}</p>
                </div>
                <Switch checked={s.bot_enabled} onCheckedChange={(v) => set("bot_enabled", v)} aria-label={t("botEnabled")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cs-keywords" className="text-xs">{t("keywords")}</Label>
                <Input id="cs-keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="status, update" />
                <p className="text-xs text-muted-foreground">{t("keywordsHint")}</p>
              </div>
              <div className="rounded-lg bg-muted/60 p-3 text-xs text-foreground">
                <p className="mb-1 font-medium text-muted-foreground">{t("exampleTitle")}</p>
                <p className="whitespace-pre-line">{t("example")}</p>
              </div>
            </section>

            {/* 2. Updates when a deal moves */}
            <section className="space-y-3 border-t border-border pt-5">
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("updatesEnabled")}</p>
                  <p className="text-xs text-muted-foreground">{t("updatesHint")}</p>
                </div>
                <Switch checked={s.updates_enabled} onCheckedChange={(v) => set("updates_enabled", v)} aria-label={t("updatesEnabled")} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cs-template" className="text-xs">{t("template")}</Label>
                <select
                  id="cs-template"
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
                    <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">{STATUS_TEMPLATE_BODY}</p>
                    <Button variant="outline" size="sm" onClick={createTemplate} disabled={creating}>
                      {creating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                      {t("createTemplate")}
                    </Button>
                  </div>
                ) : suggested.status !== "APPROVED" ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: STATUS_TEMPLATE_NAME })}</p>
                ) : null}
              </div>
            </section>

            {/* 3. Stages */}
            <section className="space-y-3 border-t border-border pt-5">
              <div>
                <p className="text-sm font-medium text-foreground">{t("stagesTitle")}</p>
                <p className="text-xs text-muted-foreground">{t("stagesHint")}</p>
              </div>
              {pipelines.length === 0 && <p className="text-xs text-muted-foreground">{t("noPipelines")}</p>}
              {pipelines.map((p) => {
                const list = stages.filter((st) => st.pipeline_id === p.id);
                if (list.length === 0) return null;
                return (
                  <div key={p.id} className="overflow-hidden rounded-lg border border-border">
                    <p className="bg-muted/50 px-3 py-2 text-xs font-semibold text-foreground">{p.name}</p>
                    <div className="hidden grid-cols-[1fr_1.4fr_auto] gap-3 border-b border-border px-3 py-1.5 text-xs uppercase tracking-wide text-muted-foreground sm:grid">
                      <span>{t("colStage")}</span>
                      <span>{t("colLabel")}</span>
                      <span>{t("colNotify")}</span>
                    </div>
                    {list.map((st) => (
                      <div key={st.id} className="grid grid-cols-1 items-center gap-2 border-b border-border px-3 py-2 last:border-b-0 sm:grid-cols-[1fr_1.4fr_auto] sm:gap-3">
                        <span className="flex items-center gap-2 text-sm text-foreground">
                          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: st.color }} />
                          {st.name}
                        </span>
                        <Input
                          value={st.customer_label ?? ""}
                          maxLength={80}
                          placeholder={st.name}
                          aria-label={t("colLabel")}
                          onChange={(e) => setStage(st.id, { customer_label: e.target.value })}
                          className="h-8"
                        />
                        <Switch
                          checked={st.notify_customer}
                          onCheckedChange={(v) => setStage(st.id, { notify_customer: v })}
                          aria-label={t("colNotify")}
                        />
                      </div>
                    ))}
                  </div>
                );
              })}
            </section>

            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>

            {recent.length > 0 && (
              <section className="space-y-2 border-t border-border pt-5">
                <p className="text-sm font-medium text-foreground">{t("recentTitle")}</p>
                <ul className="space-y-1.5">
                  {recent.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 font-medium",
                          r.outcome === "sent" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                          r.outcome === "failed" && "bg-destructive/10 text-destructive",
                          (r.outcome === "skipped" || !r.outcome) && "bg-muted text-muted-foreground",
                        )}
                      >
                        {t(`outcome.${r.outcome ?? "waiting"}`)}
                      </span>
                      <span className="text-foreground">
                        {r.deal?.title ?? "-"} &gt; {r.stage?.customer_label || r.stage?.name || "-"}
                      </span>
                      <span className="text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
                      {r.error && <span className="w-full text-muted-foreground">{r.error}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
