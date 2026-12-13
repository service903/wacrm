"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarClock, Loader2, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import {
  COMPLIANCE_TEMPLATE_NAME,
  PRESETS,
  complianceTemplatePayload,
  fillTitle,
  formatDue,
  formatMonthDay,
  parseDatesText,
  type Frequency,
} from "@/lib/compliance/calendar";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Reminder {
  id: string;
  preset: string | null;
  title: string;
  frequency: Frequency;
  day_of_month: number | null;
  dates: string[];
  days_before: number;
  tag_ids: string[];
  template_name: string | null;
  template_language: string | null;
  enabled: boolean;
  last_error: string | null;
  next_due: string | null;
  sends_from: string | null;
  recipients: number;
}

interface SendRow {
  id: string;
  due_date: string;
  status: "sending" | "sent" | "failed";
  error: string | null;
  updated_at: string;
  contact: { name: string | null; phone: string | null } | null;
  reminder: { title: string } | null;
}

interface Tag {
  id: string;
  name: string;
  color: string | null;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

interface Draft {
  id: string | null;
  preset: string | null;
  title: string;
  frequency: Frequency;
  day: string;
  datesText: string;
  daysBefore: string;
  tagIds: string[];
  template: string;
  enabled: boolean;
}

const EMPTY: Draft = {
  id: null,
  preset: null,
  title: "",
  frequency: "monthly",
  day: "7",
  datesText: "",
  daysBefore: "3",
  tagIds: [],
  template: "",
  enabled: false,
};

/**
 * /compliance (migration 095). Reminders that go to tagged clients a
 * few days before each tax due date, by WhatsApp template.
 */
export function ComplianceManager() {
  const t = useTranslations("Compliance");
  const canEdit = useCan("edit-settings");
  const [reminders, setReminders] = useState<Reminder[] | null>(null);
  const [sends, setSends] = useState<SendRow[]>([]);
  const [failed, setFailed] = useState("");
  const [tags, setTags] = useState<Tag[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/compliance", { cache: "no-store" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFailed(d.error ?? t("loadError"));
        return;
      }
      setReminders(d.reminders ?? []);
      setSends(d.sends ?? []);
    } catch {
      setFailed(t("loadError"));
    }
  }, [t]);

  const loadTemplates = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setTemplates((data ?? []) as TemplateOption[]);
  };

  useEffect(() => {
    void load();
    void loadTemplates();
    void createClient()
      .from("tags")
      .select("id, name, color")
      .order("name")
      .then(({ data }) => setTags((data ?? []) as Tag[]));
  }, [load]);

  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === COMPLIANCE_TEMPLATE_NAME);
  const tagName = (id: string) => tags.find((tg) => tg.id === id)?.name;

  async function createTemplate() {
    setCreating(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(complianceTemplatePayload()),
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

  const defaultTemplate = () => {
    const ok = approved.find((tp) => tp.name === COMPLIANCE_TEMPLATE_NAME);
    return ok ? `${ok.name}|${ok.language}` : "";
  };

  const openNew = () => setDraft({ ...EMPTY, template: defaultTemplate() });

  const openEdit = (r: Reminder) => setDraft(draftFrom(r));

  const applyPreset = (key: string) => {
    if (!draft) return;
    const p = PRESETS.find((x) => x.key === key);
    if (!p) {
      setDraft({ ...draft, preset: null });
      return;
    }
    setDraft({
      ...draft,
      preset: p.key,
      title: p.title,
      frequency: p.frequency,
      day: String(p.day_of_month ?? 7),
      datesText: (p.dates ?? []).map((md) => formatMonthDay(md)).join(", "),
      daysBefore: String(p.days_before),
    });
  };

  const bodyFor = (d: Draft) => {
    const [templateName, templateLanguage] = d.template ? d.template.split("|") : [null, null];
    return {
      preset: d.preset,
      title: d.title,
      frequency: d.frequency,
      day_of_month: d.frequency === "monthly" ? Number(d.day) : null,
      dates: d.frequency === "dates" ? (parseDatesText(d.datesText) ?? []) : [],
      days_before: Number(d.daysBefore),
      tag_ids: d.tagIds,
      template_name: templateName || null,
      template_language: templateLanguage || null,
      enabled: d.enabled,
    };
  };

  async function save(d: Draft) {
    if (d.frequency === "dates" && !parseDatesText(d.datesText)) {
      toast.error(t("datesInvalid"));
      return false;
    }
    setSaving(true);
    try {
      const res = await fetch(d.id ? `/api/compliance/${d.id}` : "/api/compliance", {
        method: d.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyFor(d)),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(out.error ?? t("saveError"));
        return false;
      }
      toast.success(t("saved"));
      await load();
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function toggle(r: Reminder, enabled: boolean) {
    await save({ ...draftFrom(r), enabled });
  }

  function draftFrom(r: Reminder): Draft {
    return {
      id: r.id,
      preset: r.preset,
      title: r.title,
      frequency: r.frequency,
      day: String(r.day_of_month ?? 7),
      datesText: r.dates.map((md) => formatMonthDay(md)).join(", "),
      daysBefore: String(r.days_before),
      tagIds: r.tag_ids,
      template: r.template_name ? `${r.template_name}|${r.template_language ?? ""}` : "",
      enabled: r.enabled,
    };
  }

  async function remove(r: Reminder) {
    if (!window.confirm(t("removeConfirm", { title: r.title }))) return;
    const res = await fetch(`/api/compliance/${r.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(t("removeError"));
      return;
    }
    toast.success(t("removed"));
    await load();
  }

  const schedule = (r: Reminder) =>
    r.frequency === "monthly"
      ? t("everyMonth", { day: r.day_of_month ?? 1 })
      : r.dates.map((md) => formatMonthDay(md)).join(", ");

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("pageTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("pageDesc")}</p>
        </div>
        <Button onClick={openNew} disabled={!canEdit}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      </div>

      {/* The WhatsApp template every reminder is sent with. */}
      {(!suggested || suggested.status !== "APPROVED") && (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-medium text-foreground">{t("templateTitle")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {suggested ? t("templatePending", { name: COMPLIANCE_TEMPLATE_NAME }) : t("templateHint")}
          </p>
          {!suggested && canEdit && (
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void createTemplate()} disabled={creating}>
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {t("createTemplate")}
            </Button>
          )}
        </div>
      )}

      {failed ? (
        <p className="text-sm text-destructive">{failed}</p>
      ) : !reminders ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : reminders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <CalendarClock className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyDesc")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {reminders.map((r) => (
            <div key={r.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{r.next_due ? fillTitle(r.title, r.next_due) : r.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {schedule(r)} · {t("daysBefore", { days: r.days_before })}
                  </p>
                </div>
                <Switch
                  checked={r.enabled}
                  disabled={!canEdit || saving}
                  onCheckedChange={(v) => void toggle(r, v)}
                  aria-label={t("on")}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                {r.tag_ids.map((id) => (
                  <span key={id} className="rounded-full border border-border px-2 py-0.5 text-foreground">
                    {tagName(id) ?? t("deletedTag")}
                  </span>
                ))}
                <span className="text-muted-foreground">{t("clients", { count: r.recipients })}</span>
              </div>
              {r.next_due && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {r.enabled
                    ? t("nextDue", { due: formatDue(r.next_due), from: formatDue(r.sends_from ?? r.next_due) })
                    : t("nextDueOff", { due: formatDue(r.next_due) })}
                </p>
              )}
              {r.last_error && <p className="mt-1 text-xs text-destructive">{r.last_error}</p>}
              {canEdit && (
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
                    <Pencil className="size-3.5" />
                    {t("edit")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove(r)}>
                    <Trash2 className="size-3.5" />
                    {t("remove")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {sends.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">{t("logTitle")}</h2>
          <div className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
            {sends.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <div className="min-w-0">
                  <p className="truncate text-foreground">{s.contact?.name || s.contact?.phone || "-"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {s.reminder ? fillTitle(s.reminder.title, s.due_date) : "-"} · {formatDue(s.due_date)}
                  </p>
                  {s.status === "failed" && s.error && <p className="text-xs text-destructive">{s.error}</p>}
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs",
                    s.status === "sent" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                    s.status === "failed" && "bg-destructive/15 text-destructive",
                    s.status === "sending" && "bg-muted text-muted-foreground",
                  )}
                >
                  {t(`status_${s.status}`)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("editTitle") : t("addTitle")}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
              {!draft.id && (
                <div className="space-y-1.5">
                  <Label htmlFor="cr-preset" className="text-xs">{t("startFrom")}</Label>
                  <select
                    id="cr-preset"
                    className={SELECT_CLASS}
                    value={draft.preset ?? ""}
                    onChange={(e) => applyPreset(e.target.value)}
                  >
                    <option value="">{t("ownReminder")}</option>
                    {PRESETS.map((p) => (
                      <option key={p.key} value={p.key}>
                        {t(`preset_${p.key}`)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="cr-title" className="text-xs">{t("whatDue")}</Label>
                <Input
                  id="cr-title"
                  value={draft.title}
                  maxLength={120}
                  placeholder={t("whatDuePlaceholder")}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">{t("whatDueHint")}</p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t("repeats")}</Label>
                <div className="flex gap-1 rounded-lg bg-muted p-1">
                  {(["monthly", "dates"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setDraft({ ...draft, frequency: f })}
                      className={cn(
                        "flex-1 rounded-md px-3 py-1.5 text-sm",
                        draft.frequency === f ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      {f === "monthly" ? t("monthly") : t("fixedDates")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {draft.frequency === "monthly" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="cr-day" className="text-xs">{t("dayOfMonth")}</Label>
                    <Input
                      id="cr-day"
                      type="number"
                      min={1}
                      max={31}
                      value={draft.day}
                      onChange={(e) => setDraft({ ...draft, day: e.target.value })}
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="cr-dates" className="text-xs">{t("dates")}</Label>
                    <Input
                      id="cr-dates"
                      value={draft.datesText}
                      placeholder="15 Jun, 15 Sep, 15 Dec, 15 Mar"
                      onChange={(e) => setDraft({ ...draft, datesText: e.target.value })}
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="cr-before" className="text-xs">{t("daysBeforeLabel")}</Label>
                  <Input
                    id="cr-before"
                    type="number"
                    min={0}
                    max={30}
                    value={draft.daysBefore}
                    onChange={(e) => setDraft({ ...draft, daysBefore: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t("clientTags")}</Label>
                {tags.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("noTags")}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tg) => {
                      const on = draft.tagIds.includes(tg.id);
                      return (
                        <button
                          key={tg.id}
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              tagIds: on ? draft.tagIds.filter((x) => x !== tg.id) : [...draft.tagIds, tg.id],
                            })
                          }
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-xs",
                            on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground",
                          )}
                        >
                          {tg.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">{t("clientTagsHint")}</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cr-template" className="text-xs">{t("template")}</Label>
                <select
                  id="cr-template"
                  className={SELECT_CLASS}
                  value={draft.template}
                  onChange={(e) => setDraft({ ...draft, template: e.target.value })}
                >
                  <option value="">{t("noTemplate")}</option>
                  {approved.map((tp) => (
                    <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>
                      {tp.name} ({tp.language})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("on")}</p>
                  <p className="text-xs text-muted-foreground">{t("onHint")}</p>
                </div>
                <Switch checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} aria-label={t("on")} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              {t("cancel")}
            </Button>
            <Button
              disabled={saving || !draft?.title.trim()}
              onClick={async () => {
                if (draft && (await save(draft))) setDraft(null);
              }}
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
