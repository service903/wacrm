"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createClient } from "@/lib/supabase/client";
import type { Member } from "@/components/tasks/task-dialog";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof DAYS)[number];

interface Settings {
  enabled: boolean;
  slug: string;
  title: string;
  description: string;
  timezone: string;
  slot_minutes: number;
  buffer_minutes: number;
  min_notice_hours: number;
  max_days_ahead: number;
  working_hours: Partial<Record<Day, [string, string][]>>;
  location: string;
  meet_link: string;
  staff_id: string | null;
  country_code: string;
  confirm_template: string | null;
  confirm_language: string | null;
  reminder_template: string | null;
  reminder_language: string | null;
  remind_day_before: boolean;
  remind_hour_before: boolean;
}

interface TemplateOption {
  name: string;
  language: string | null;
  body_text: string;
}

export function BookingSettingsDialog({
  open,
  onOpenChange,
  members,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
}) {
  const t = useTranslations("Calendar.booking");
  const [s, setS] = useState<Settings | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/booking-settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => !cancelled && d?.settings && setS(d.settings))
      .catch(() => toast.error(t("loadFailed")));
    createClient()
      .from("message_templates")
      .select("name, language, body_text")
      .eq("status", "APPROVED")
      .order("name")
      .then(({ data }) => !cancelled && setTemplates((data ?? []) as TemplateOption[]));
    return () => {
      cancelled = true;
    };
  }, [open, t]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));

  function setDay(day: Day, on: boolean, from?: string, to?: string) {
    if (!s) return;
    const cur = s.working_hours[day]?.[0] ?? ["09:00", "18:00"];
    set("working_hours", { ...s.working_hours, [day]: on ? [[from ?? cur[0], to ?? cur[1]]] : [] });
  }

  async function save() {
    if (!s) return;
    setSaving(true);
    try {
      const res = await fetch("/api/booking-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("saveFailed"));
        return;
      }
      setS(data.settings);
      toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  }

  const url = s && typeof window !== "undefined" ? `${window.location.origin}/book/${s.slug}` : "";
  const field = "h-9 w-full rounded-md border border-border bg-muted px-2 text-sm";
  const tplValue = (name: string | null, lang: string | null) => (name ? `${name}|${lang ?? ""}` : "");
  const pickTpl = (v: string, kind: "confirm" | "reminder") => {
    const [name, lang] = v ? v.split("|") : [null, null];
    setS((p) => (p ? { ...p, [`${kind}_template`]: name || null, [`${kind}_language`]: lang || null } : p));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className=" overflow-y-auto bg-popover border-border text-popover-foreground sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
        </DialogHeader>
        {!s ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="space-y-5">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} />
              {t("enabled")}
            </label>

            <div className="space-y-2">
              <Label htmlFor="bk-slug">{t("address")}</Label>
              <div className="flex items-center gap-1">
                <span className="hidden text-sm text-muted-foreground sm:inline">/book/</span>
                <Input
                  id="bk-slug"
                  value={s.slug}
                  maxLength={40}
                  onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                  className="bg-muted"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-9 shrink-0"
                  aria-label={t("copy")}
                  onClick={() => {
                    void navigator.clipboard.writeText(url);
                    toast.success(t("copied"));
                  }}
                >
                  <Copy className="size-4" />
                </Button>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t("open")}
                  className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border hover:bg-muted"
                >
                  <ExternalLink className="size-4" />
                </a>
              </div>
              <p className="break-all text-xs text-muted-foreground">{url}</p>
              <p className="text-xs text-muted-foreground">{t("saveFirst")}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="bk-title">{t("title")}</Label>
                <Input id="bk-title" value={s.title} maxLength={120} onChange={(e) => set("title", e.target.value)} className="bg-muted" />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="bk-desc">{t("description")}</Label>
                <Textarea id="bk-desc" value={s.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} className="bg-muted" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-staff">{t("staff")}</Label>
                <select id="bk-staff" value={s.staff_id ?? ""} onChange={(e) => set("staff_id", e.target.value || null)} className={field}>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name || m.email}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-slot">{t("slot")}</Label>
                <select id="bk-slot" value={s.slot_minutes} onChange={(e) => set("slot_minutes", Number(e.target.value))} className={field}>
                  {[15, 20, 30, 45, 60, 90, 120].map((m) => (
                    <option key={m} value={m}>
                      {t("minutes", { n: m })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-gap">{t("gap")}</Label>
                <select id="bk-gap" value={s.buffer_minutes} onChange={(e) => set("buffer_minutes", Number(e.target.value))} className={field}>
                  {[0, 5, 10, 15, 30, 60].map((m) => (
                    <option key={m} value={m}>
                      {t("minutes", { n: m })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-notice">{t("notice")}</Label>
                <select id="bk-notice" value={s.min_notice_hours} onChange={(e) => set("min_notice_hours", Number(e.target.value))} className={field}>
                  {[0, 1, 2, 4, 12, 24, 48].map((h) => (
                    <option key={h} value={h}>
                      {t("hoursCount", { n: h })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-ahead">{t("ahead")}</Label>
                <select id="bk-ahead" value={s.max_days_ahead} onChange={(e) => set("max_days_ahead", Number(e.target.value))} className={field}>
                  {[7, 14, 30, 60, 90].map((d) => (
                    <option key={d} value={d}>
                      {t("daysCount", { n: d })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-cc">{t("countryCode")}</Label>
                <Input id="bk-cc" value={s.country_code} maxLength={4} onChange={(e) => set("country_code", e.target.value.replace(/\D/g, ""))} className="bg-muted" />
              </div>
            </div>

            <div className="space-y-2">
              <Label>{t("hours")}</Label>
              <div className="space-y-1.5">
                {DAYS.map((day) => {
                  const range = s.working_hours[day]?.[0];
                  return (
                    <div key={day} className="flex flex-wrap items-center gap-2 text-sm">
                      <label className="flex w-full items-center gap-2 sm:w-28">
                        <input type="checkbox" checked={Boolean(range)} onChange={(e) => setDay(day, e.target.checked)} />
                        {t(`days.${day}`)}
                      </label>
                      {range ? (
                        <>
                          <Input type="time" step={900} value={range[0]} onChange={(e) => setDay(day, true, e.target.value, range[1])} className="h-8 min-w-0 flex-1 bg-muted px-2 sm:w-36 sm:flex-none sm:px-3" />
                          <span className="text-muted-foreground">{t("to")}</span>
                          <Input type="time" step={900} value={range[1]} onChange={(e) => setDay(day, true, range[0], e.target.value)} className="h-8 min-w-0 flex-1 bg-muted px-2 sm:w-36 sm:flex-none sm:px-3" />
                        </>
                      ) : (
                        <span className="text-muted-foreground">{t("closed")}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="bk-place">{t("place")}</Label>
                <Input id="bk-place" value={s.location} maxLength={300} onChange={(e) => set("location", e.target.value)} className="bg-muted" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bk-link">{t("meetLink")}</Label>
                <Input id="bk-link" value={s.meet_link} maxLength={500} placeholder="https://meet.google.com/..." onChange={(e) => set("meet_link", e.target.value)} className="bg-muted" />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-sm font-medium">{t("whatsappHeading")}</p>
              <p className="text-xs text-muted-foreground">{t("variables")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="bk-confirm">{t("confirmTemplate")}</Label>
                  <select id="bk-confirm" value={tplValue(s.confirm_template, s.confirm_language)} onChange={(e) => pickTpl(e.target.value, "confirm")} className={field}>
                    <option value="">{t("noTemplate")}</option>
                    {templates.map((tp) => (
                      <option key={`${tp.name}|${tp.language}`} value={tplValue(tp.name, tp.language)}>
                        {tp.name} ({tp.language})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bk-reminder">{t("reminderTemplate")}</Label>
                  <select id="bk-reminder" value={tplValue(s.reminder_template, s.reminder_language)} onChange={(e) => pickTpl(e.target.value, "reminder")} className={field}>
                    <option value="">{t("noTemplate")}</option>
                    {templates.map((tp) => (
                      <option key={`${tp.name}|${tp.language}`} value={tplValue(tp.name, tp.language)}>
                        {tp.name} ({tp.language})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={s.remind_day_before} onChange={(e) => set("remind_day_before", e.target.checked)} />
                {t("dayBefore")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={s.remind_hour_before} onChange={(e) => set("remind_hour_before", e.target.checked)} />
                {t("hourBefore")}
              </label>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={() => void save()} disabled={!s || saving}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
