"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowLeft, ArrowUp, CalendarClock, Loader2, Pause, Pencil, Play, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";
import { listTimeZones } from "@/lib/automations/time-of-day";
import { cn } from "@/lib/utils";

import { SeriesStatusBadge, type SeriesStatus } from "./series-status";

interface Series {
  id: string;
  name: string;
  list_id: string | null;
  status: SeriesStatus;
  send_days: number[];
  send_hour: number;
  time_zone: string;
  include_existing: boolean;
  started_at: string | null;
  error: string | null;
}

interface Step {
  id: string;
  name: string;
  subject: string;
  series_position: number;
  series_delay_days: number;
  sent_count: number;
  failed_count: number;
  delivered_count: number;
  opened_count: number;
  clicked_count: number;
  bounced_count: number;
  ready: boolean;
  waiting: number;
}

interface Detail {
  series: Series;
  list: { id: string; name: string; member_count: number } | null;
  steps: Step[];
  people: { active: number; completed: number; stopped: number };
  activation_problem: string | null;
  setup_problem: string | null;
  next_window: string;
}

interface MailingList {
  id: string;
  name: string;
  member_count: number;
}

interface CampaignOption {
  id: string;
  name: string;
  subject: string;
  status: string;
}

type PeopleFilter = "active" | "completed" | "stopped";

interface Person {
  id: string;
  email: string;
  name: string;
  status: PeopleFilter;
  joined_at: string;
  steps_sent: number;
  last_sent_at: string | null;
  next_send_at: string | null;
  stop_reason: "removed" | "unsubscribed" | "failed" | "manual" | null;
  error: string | null;
}

const field = "h-9 w-full rounded-md border border-border bg-muted px-2 text-sm";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "Request failed");
  return data as T;
}

function pct(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "–";
}

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** A series: its list, send window, emails in order, and the people on it. */
export function SeriesEditor({ id }: { id: string }) {
  const t = useTranslations("EmailMarketing.series");
  const locale = useLocale();
  const router = useRouter();
  const canEdit = useCan("send-messages");

  const [detail, setDetail] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [draft, setDraft] = useState<Series | null>(null);
  const [lists, setLists] = useState<MailingList[]>([]);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [delays, setDelays] = useState<Record<string, string>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState("");

  const [filter, setFilter] = useState<PeopleFilter>("active");
  const [people, setPeople] = useState<Person[]>([]);
  const [peopleTotal, setPeopleTotal] = useState(0);
  const [peopleLoading, setPeopleLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await call<Detail>(`/api/email/series/${id}`);
      setDetail(data);
      setDraft(data.series);
      setDelays(Object.fromEntries(data.steps.map((s) => [s.id, String(s.series_delay_days)])));
    } catch {
      setMissing(true);
    }
  }, [id]);

  const loadPeople = useCallback(
    async (offset = 0) => {
      setPeopleLoading(true);
      try {
        const data = await call<{ people: Person[]; total: number }>(`/api/email/series/${id}/people?status=${filter}&offset=${offset}`);
        setPeople((cur) => (offset ? [...cur, ...data.people] : data.people));
        setPeopleTotal(data.total);
      } catch {
        setPeople([]);
      } finally {
        setPeopleLoading(false);
      }
    },
    [id, filter],
  );

  useEffect(() => {
    void load();
    call<{ lists: MailingList[] }>("/api/email/lists")
      .then((d) => setLists(d.lists ?? []))
      .catch(() => undefined);
  }, [load]);

  useEffect(() => {
    void loadPeople(0);
  }, [loadPeople]);

  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
    // 4 Jan 1970 was a Sunday.
    return Array.from({ length: 7 }, (_, d) => fmt.format(new Date(Date.UTC(1970, 0, 4 + d))));
  }, [locale]);

  const zones = useMemo(() => listTimeZones(draft?.time_zone), [draft?.time_zone]);

  const dirty = useMemo(() => {
    if (!detail || !draft) return false;
    const a = detail.series;
    return (
      a.name !== draft.name ||
      a.list_id !== draft.list_id ||
      a.send_days.join(",") !== draft.send_days.join(",") ||
      a.send_hour !== draft.send_hour ||
      a.time_zone !== draft.time_zone ||
      a.include_existing !== draft.include_existing
    );
  }, [detail, draft]);

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t("saveFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function save(): Promise<boolean> {
    if (!draft) return false;
    setSaving(true);
    try {
      await call(`/api/email/series/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: draft.name,
          list_id: draft.list_id,
          send_days: draft.send_days,
          send_hour: draft.send_hour,
          time_zone: draft.time_zone,
          include_existing: draft.include_existing,
        }),
      });
      toast.success(t("savedToast"));
      await load();
      return true;
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t("saveFailed"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(status: "active" | "paused") {
    if (status === "active" && detail?.series.status === "draft") {
      const existing = draft?.include_existing ? detail?.list?.member_count ?? 0 : 0;
      if (!window.confirm(existing ? t("switchOnConfirmExisting", { count: existing }) : t("switchOnConfirm"))) return;
    }
    if (dirty && !(await save())) return;
    await run(status, async () => {
      await call(`/api/email/series/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      toast.success(status === "active" ? t("onToast") : t("pausedToast"));
      await load();
      await loadPeople(0);
    });
  }

  async function remove() {
    if (!window.confirm(t("deleteConfirm"))) return;
    await run("delete", async () => {
      await call(`/api/email/series/${id}`, { method: "DELETE" });
      router.push("/email-marketing?tab=series");
    });
  }

  async function openAdd() {
    setPicked([]);
    setSearch("");
    setAddOpen(true);
    try {
      const d = await call<{ campaigns: CampaignOption[] }>("/api/email/campaigns");
      setCampaigns(d.campaigns ?? []);
    } catch {
      setCampaigns([]);
    }
  }

  async function addPicked() {
    // In the order shown (by name), so "week 1" comes before "week 2".
    const order = sortedCampaigns.filter((c) => picked.includes(c.id)).map((c) => c.id);
    await run("add", async () => {
      await call(`/api/email/series/${id}/steps`, { method: "POST", body: JSON.stringify({ campaign_ids: order }) });
      setAddOpen(false);
      toast.success(t("addedToast", { count: order.length }));
      await load();
    });
  }

  async function addBlank() {
    await run("blank", async () => {
      const r = await call<{ step_ids: string[] }>(`/api/email/series/${id}/steps`, { method: "POST", body: JSON.stringify({ blank: true }) });
      router.push(`/email-marketing/${r.step_ids[0]}`);
    });
  }

  async function patchStep(stepId: string, body: Record<string, unknown>) {
    await run(`step-${stepId}`, async () => {
      await call(`/api/email/series/${id}/steps/${stepId}`, { method: "PATCH", body: JSON.stringify(body) });
      await load();
    });
  }

  async function saveDelay(step: Step) {
    const raw = delays[step.id];
    const n = Number(raw);
    if (raw === undefined || raw === "" || !Number.isInteger(n) || n < 0 || n > 365) {
      setDelays((d) => ({ ...d, [step.id]: String(step.series_delay_days) }));
      if (raw !== String(step.series_delay_days)) toast.error(t("delayInvalid"));
      return;
    }
    if (n === step.series_delay_days) return;
    await patchStep(step.id, { delay_days: n });
  }

  async function removeStep(step: Step) {
    if (!window.confirm(step.sent_count ? t("removeStepConfirmSent", { count: step.sent_count }) : t("removeStepConfirm"))) return;
    await run(`step-${step.id}`, async () => {
      await call(`/api/email/series/${id}/steps/${step.id}`, { method: "DELETE" });
      await load();
    });
  }

  async function personAction(p: Person, action: "stop" | "resume") {
    await run(`person-${p.id}`, async () => {
      await call(`/api/email/series/${id}/people`, { method: "POST", body: JSON.stringify({ enrollment_id: p.id, action }) });
      await load();
      await loadPeople(0);
    });
  }

  const sortedCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns
      .filter((c) => !q || `${c.name} ${c.subject}`.toLowerCase().includes(q))
      .sort((a, b) => (a.name || a.subject).localeCompare(b.name || b.subject, undefined, { numeric: true, sensitivity: "base" }));
  }, [campaigns, search]);

  if (missing) {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <p className="font-medium text-foreground">{t("notFound")}</p>
        <Link href="/email-marketing?tab=series" className="mt-3 inline-block text-sm text-primary hover:underline">
          {t("back")}
        </Link>
      </div>
    );
  }
  if (!detail || !draft) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const s = detail.series;
  const steps = detail.steps;
  const memberCount = lists.find((l) => l.id === draft.list_id)?.member_count ?? (draft.list_id === detail.list?.id ? detail.list?.member_count : 0) ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link href="/email-marketing?tab=series" aria-label={t("back")} className={buttonVariants({ variant: "ghost", size: "icon" })}>
            <ArrowLeft className="size-4" />
          </Link>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t("pageLabel")}</p>
            <p className="truncate font-semibold text-foreground">{s.name || t("untitled")}</p>
          </div>
          <SeriesStatusBadge status={s.status} />
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {s.status === "draft" && (
              <Button onClick={() => setStatus("active")} disabled={busy !== null || Boolean(detail.activation_problem) || Boolean(detail.setup_problem)}>
                {busy === "active" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                {t("switchOn")}
              </Button>
            )}
            {s.status === "active" && (
              <Button variant="outline" onClick={() => setStatus("paused")} disabled={busy !== null}>
                {busy === "paused" ? <Loader2 className="size-4 animate-spin" /> : <Pause className="size-4" />}
                {t("pause")}
              </Button>
            )}
            {s.status === "paused" && (
              <Button onClick={() => setStatus("active")} disabled={busy !== null || Boolean(detail.activation_problem)}>
                {busy === "active" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                {t("resume")}
              </Button>
            )}
            <Button variant="ghost" onClick={remove} disabled={busy !== null} className="text-muted-foreground">
              <Trash2 className="size-4" />
              {t("delete")}
            </Button>
          </div>
        )}
      </div>

      {detail.setup_problem && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {detail.setup_problem}
        </p>
      )}
      {s.status !== "active" && detail.activation_problem && (
        <p className="rounded-lg bg-muted px-4 py-2.5 text-sm text-muted-foreground">{t("notReady", { problem: detail.activation_problem })}</p>
      )}
      {s.status === "active" && (
        <p className="rounded-lg bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
          <CalendarClock className="mr-1.5 inline size-4" />
          {t("onNote", { when: when(detail.next_window) })}
        </p>
      )}
      {s.status === "paused" && (
        <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{t("pausedNote")}</p>
      )}
      {s.error && s.status === "active" && (
        <p className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">{s.error}</p>
      )}

      {/* Numbers */}
      <div className="grid grid-cols-3 gap-3">
        {(["active", "completed", "stopped"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className="rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
          >
            <p className="text-xs text-muted-foreground">{t(`people.${k}`)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{detail.people[k].toLocaleString()}</p>
          </button>
        ))}
      </div>

      {/* Settings */}
      <div className="space-y-5 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="s-name">{t("field.name")}</Label>
            <Input
              id="s-name"
              value={draft.name}
              maxLength={150}
              disabled={!canEdit}
              placeholder={t("field.namePlaceholder")}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-list">{t("field.list")}</Label>
            <select
              id="s-list"
              value={draft.list_id ?? ""}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, list_id: e.target.value || null })}
              className={field}
            >
              <option value="">{t("field.listPick")}</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {t("field.listOption", { name: l.name, count: l.member_count })}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">{t("field.listHint")}</p>
          </div>
        </div>

        <div className="space-y-2">
          <Label>{t("field.window")}</Label>
          <div className="flex flex-wrap gap-2">
            {weekdays.map((label, d) => {
              const on = draft.send_days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  disabled={!canEdit}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      send_days: on ? draft.send_days.filter((x) => x !== d) : [...draft.send_days, d].sort((a, b) => a - b),
                    })
                  }
                  className={cn(
                    "rounded-full border px-3 py-1 text-sm",
                    on ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              aria-label={t("field.time")}
              value={draft.send_hour}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, send_hour: Number(e.target.value) })}
              className={field}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {t("field.hourOption", { from: `${String(h).padStart(2, "0")}:00`, to: `${String((h + 1) % 24).padStart(2, "0")}:00` })}
                </option>
              ))}
            </select>
            <select
              aria-label={t("field.timeZone")}
              value={draft.time_zone}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, time_zone: e.target.value })}
              className={field}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">{t("field.windowHint")}</p>
          {draft.send_days.length === 0 && <p className="text-xs text-red-600">{t("field.noDays")}</p>}
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={draft.include_existing}
            disabled={!canEdit}
            onChange={(e) => setDraft({ ...draft, include_existing: e.target.checked })}
          />
          <span>
            <span className="font-medium text-foreground">{t("field.existing", { count: memberCount })}</span>
            <span className="block text-xs text-muted-foreground">{t("field.existingHint")}</span>
          </span>
        </label>

        {canEdit && (
          <div>
            <Button variant="outline" onClick={save} disabled={!dirty || saving || draft.send_days.length === 0}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {dirty ? t("save") : t("savedState")}
            </Button>
          </div>
        )}
      </div>

      {/* Emails */}
      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <p className="font-medium text-foreground">{t("emails.title")}</p>
            <p className="text-xs text-muted-foreground">{t("emails.hint")}</p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={openAdd} disabled={busy !== null}>
                <Plus className="size-4" />
                {t("emails.fromCampaigns")}
              </Button>
              <Button variant="outline" size="sm" onClick={addBlank} disabled={busy !== null}>
                {busy === "blank" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                {t("emails.blank")}
              </Button>
            </div>
          )}
        </div>
        {steps.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("emails.empty")}</p>
        ) : (
          <ol>
            {steps.map((step, i) => (
              <li key={step.id} className="border-t border-border px-4 py-3 first:border-t-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <CalendarClock className="size-3.5" />
                  {canEdit ? (
                    <span className="flex items-center gap-1.5">
                      <Input
                        aria-label={t("emails.waitLabel")}
                        type="number"
                        min={0}
                        max={365}
                        value={delays[step.id] ?? ""}
                        onChange={(e) => setDelays((d) => ({ ...d, [step.id]: e.target.value }))}
                        onBlur={() => void saveDelay(step)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                        }}
                        className="h-7 w-16 px-2 text-xs"
                      />
                      {i === 0 ? t("emails.daysAfterJoining") : t("emails.daysAfterPrevious")}
                    </span>
                  ) : (
                    <span>
                      {i === 0
                        ? t("emails.waitFirst", { days: step.series_delay_days })
                        : t("emails.waitNext", { days: step.series_delay_days })}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-foreground">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <Link href={`/email-marketing/${step.id}`} className="font-medium text-foreground hover:underline">
                        {step.subject || step.name || t("untitledEmail")}
                      </Link>
                      {step.name && step.subject && <p className="truncate text-xs text-muted-foreground">{step.name}</p>}
                      {!step.ready && <p className="text-xs text-amber-700 dark:text-amber-300">{t("emails.notReady")}</p>}
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {t("emails.stats", {
                          sent: step.sent_count,
                          opened: pct(step.opened_count, step.sent_count),
                          clicked: pct(step.clicked_count, step.sent_count),
                          waiting: step.waiting,
                        })}
                      </p>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <Link href={`/email-marketing/${step.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                        <Pencil className="size-4" />
                        {t("emails.edit")}
                      </Link>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("emails.up")}
                        disabled={i === 0 || busy !== null}
                        onClick={() => patchStep(step.id, { move: "up" })}
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("emails.down")}
                        disabled={i === steps.length - 1 || busy !== null}
                        onClick={() => patchStep(step.id, { move: "down" })}
                      >
                        <ArrowDown className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("emails.remove")}
                        disabled={busy !== null}
                        onClick={() => removeStep(step)}
                        className="text-muted-foreground"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* People */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <p className="font-medium text-foreground">{t("people.title")}</p>
          <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
            {(["active", "completed", "stopped"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={cn(
                  "rounded-md px-3 py-1 text-sm",
                  filter === k ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground",
                )}
              >
                {t(`people.${k}`)} ({detail.people[k].toLocaleString()})
              </button>
            ))}
          </div>
        </div>
        {people.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {peopleLoading ? <Loader2 className="mx-auto size-5 animate-spin" /> : t(`people.empty.${filter}`)}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t("people.person")}</th>
                <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">{t("people.had")}</th>
                <th className="hidden px-4 py-2 font-medium md:table-cell">{t("people.next")}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="max-w-0 px-4 py-2">
                    <p className="truncate font-medium text-foreground">{p.name || p.email}</p>
                    {p.name && <p className="truncate text-xs text-muted-foreground">{p.email}</p>}
                  </td>
                  <td className="hidden px-4 py-2 text-right tabular-nums sm:table-cell">
                    {t("people.hadValue", { had: p.steps_sent, total: steps.length })}
                  </td>
                  <td className="hidden px-4 py-2 text-muted-foreground md:table-cell">
                    {p.status === "active"
                      ? s.status === "active"
                        ? when(p.next_send_at)
                        : t("people.waitingPaused")
                      : p.status === "completed"
                        ? t("people.finishedOn", { when: when(p.last_sent_at) })
                        : t(`people.reason.${p.stop_reason ?? "manual"}`)}
                    {p.error && <span className="block truncate text-xs text-red-700 dark:text-red-300">{p.error}</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {canEdit && p.status === "active" && (
                      <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => personAction(p, "stop")}>
                        {t("people.stop")}
                      </Button>
                    )}
                    {canEdit && p.status === "stopped" && (
                      <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => personAction(p, "resume")}>
                        {t("people.resume")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {people.length < peopleTotal && (
          <div className="border-t border-border px-4 py-2 text-center">
            <Button variant="ghost" size="sm" disabled={peopleLoading} onClick={() => loadPeople(people.length)}>
              {peopleLoading && <Loader2 className="size-4 animate-spin" />}
              {t("people.more")}
            </Button>
          </div>
        )}
      </div>

      {/* Add from campaigns */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("add.title")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("add.hint")}</p>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("add.search")} className="pl-8" />
          </div>
          <div className="max-h-80 overflow-y-auto rounded-lg border border-border">
            {sortedCampaigns.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("add.none")}</p>
            ) : (
              sortedCampaigns.map((c) => {
                const on = picked.includes(c.id);
                return (
                  <label key={c.id} className="flex cursor-pointer items-start gap-2 border-b border-border px-3 py-2 text-sm last:border-b-0 hover:bg-muted/40">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={on}
                      onChange={() => setPicked((cur) => (on ? cur.filter((x) => x !== c.id) : [...cur, c.id]))}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{c.name || c.subject || t("untitledEmail")}</span>
                      {c.name && c.subject && <span className="block truncate text-xs text-muted-foreground">{c.subject}</span>}
                    </span>
                  </label>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={addPicked} disabled={picked.length === 0 || busy !== null}>
              {busy === "add" && <Loader2 className="size-4 animate-spin" />}
              {t("add.button", { count: picked.length })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
