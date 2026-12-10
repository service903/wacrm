"use client";

import { useEffect, useState } from "react";
import { BellRing, Loader2, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

/** The name of the template "Create it for me" submits. */
const SUGGESTED_NAME = "payment_reminder";
const SUGGESTED_BODY =
  "Hi {{1}}, this is a friendly reminder that invoice {{2}} for ₹{{3}} was due on {{4}}. You can see the invoice and pay by UPI with the button below. If you have already paid, please ignore this message. Thank you for choosing {{5}}.";

interface Settings {
  enabled: boolean;
  due_days: number;
  schedule: number[];
  template_name: string | null;
  template_language: string | null;
  upi_id: string | null;
  payee_name: string | null;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

/**
 * Settings > Invoices > Payment reminders (migration 085). Unpaid
 * invoices are chased on WhatsApp until they are paid.
 */
export function PaymentReminderSettings() {
  const t = useTranslations("PaymentReminders");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<Settings | null>(null);
  const [days, setDays] = useState("0, 3, 7, 15");
  const [payBase, setPayBase] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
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
    fetch("/api/invoices/reminder-settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) {
          setFailed(d.error ?? t("loadError"));
          return;
        }
        setS(d.settings);
        setDays((d.settings.schedule as number[]).join(", "));
        setPayBase(d.payBase ?? null);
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
  const suggested = templates.find((tp) => tp.name === SUGGESTED_NAME);

  const parseDays = (): number[] | null => {
    const list = days.split(/[\s,]+/).filter(Boolean).map(Number);
    if (list.length < 1 || list.length > 6 || list.some((n) => !Number.isInteger(n) || n < 0 || n > 120)) return null;
    return [...new Set(list)].sort((a, b) => a - b);
  };

  async function save() {
    if (!s) return;
    const schedule = parseDays();
    if (!schedule) {
      toast.error(t("daysInvalid"));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/invoices/reminder-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, schedule }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setS(d.settings);
      setDays((d.settings.schedule as number[]).join(", "));
      toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  }

  /** Sends the suggested template to Meta for approval. */
  async function createTemplate() {
    if (!payBase || !payBase.startsWith("https://")) {
      toast.error(t("noSiteUrl"));
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: SUGGESTED_NAME,
          category: "UTILITY",
          language: "en",
          body_text: SUGGESTED_BODY,
          sample_values: { body: ["Anu", "INV/26-27/0012", "17,699.00", "12 Dec 2026", "Legalright"] },
          buttons: [
            {
              type: "URL",
              text: t("buttonText"),
              url: `${payBase}{{1}}`,
              example: `${payBase}x7Kq2mVb9TzR4LwPa1NcYe`,
            },
          ],
        }),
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

  const tplValue = s?.template_name ? `${s.template_name}|${s.template_language ?? ""}` : "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-5 text-primary" />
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
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
              </div>
              <Switch checked={s.enabled} onCheckedChange={(v) => set("enabled", v)} aria-label={t("enabled")} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pr-due" className="text-xs">{t("dueDays")}</Label>
                <Input
                  id="pr-due"
                  type="number"
                  min={0}
                  max={365}
                  value={s.due_days}
                  onChange={(e) => set("due_days", Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
                />
                <p className="text-xs text-muted-foreground">{t("dueDaysHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pr-days" className="text-xs">{t("days")}</Label>
                <Input id="pr-days" value={days} onChange={(e) => setDays(e.target.value)} placeholder="0, 3, 7, 15" />
                <p className="text-xs text-muted-foreground">{t("daysHint")}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pr-template" className="text-xs">{t("template")}</Label>
              <select
                id="pr-template"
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
                    {SUGGESTED_BODY}
                    {"\n"}[{t("buttonText")}]
                  </p>
                  <Button variant="outline" size="sm" onClick={createTemplate} disabled={creating}>
                    {creating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                    {t("createTemplate")}
                  </Button>
                </div>
              ) : suggested.status !== "APPROVED" ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: SUGGESTED_NAME })}</p>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pr-upi" className="text-xs">{t("upiId")}</Label>
                <Input
                  id="pr-upi"
                  value={s.upi_id ?? ""}
                  onChange={(e) => set("upi_id", e.target.value.trim() || null)}
                  placeholder="yourbusiness@okhdfcbank"
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">{t("upiHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pr-payee" className="text-xs">{t("payee")}</Label>
                <Input id="pr-payee" value={s.payee_name ?? ""} maxLength={60} onChange={(e) => set("payee_name", e.target.value || null)} />
                <p className="text-xs text-muted-foreground">{t("payeeHint")}</p>
              </div>
            </div>

            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
