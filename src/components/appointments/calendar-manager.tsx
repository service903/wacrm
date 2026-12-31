"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { addDays, format, isSameDay, startOfDay, startOfWeek } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Globe, Loader2, Plus, Video } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { canJoin } from "@/lib/appointments/meet-link";
import type { Member } from "@/components/tasks/task-dialog";

import { AppointmentDialog, STATUS_STYLE, type AppointmentItem } from "./appointment-dialog";
import { JoinLink } from "./meet-link-field";
import { BookingSettingsDialog } from "./booking-settings-dialog";

type View = "week" | "day" | "list";

export function useMembers() {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.members && setMembers(d.members))
      .catch(() => {});
  }, []);
  return members;
}

export function AppointmentCard({
  a,
  members,
  onClick,
  showDate = false,
}: {
  a: AppointmentItem;
  members: Member[];
  onClick: () => void;
  showDate?: boolean;
}) {
  const t = useTranslations("Calendar");
  const staff = members.find((m) => m.user_id === a.staff_id);
  const who = a.contact?.name || a.customer_name || a.contact?.phone;
  return (
    <div className={`rounded-md border border-border border-l-4 bg-card hover:bg-muted ${STATUS_STYLE[a.status]}`}>
      <button type="button" onClick={onClick} className="block w-full px-2.5 py-1.5 text-left text-sm">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          {showDate && <span>{format(new Date(a.starts_at), "EEE d MMM")} · </span>}
          <span>
            {t("timeRange", { from: format(new Date(a.starts_at), "h:mm a"), to: format(new Date(a.ends_at), "h:mm a") })}
          </span>
          {a.meet_link && <Video className="ml-auto size-3.5" />}
          {a.source === "booking_page" && <Globe className={`size-3.5 ${a.meet_link ? "" : "ml-auto"}`} aria-label={t("bookedOnline")} />}
        </div>
        <div className="truncate font-medium">{a.title}</div>
        {(who || staff) && (
          <div className="truncate text-xs text-muted-foreground">
            {who}
            {who && staff ? " · " : ""}
            {staff ? staff.full_name || staff.email : ""}
          </div>
        )}
        {a.status !== "booked" && <div className="text-xs text-muted-foreground">{t(`status.${a.status}`)}</div>}
      </button>
      {canJoin(a) && (
        <div className="px-2.5 pb-2">
          <JoinLink href={a.meet_link} />
        </div>
      )}
    </div>
  );
}

export function CalendarManager() {
  const t = useTranslations("Calendar");
  const canEdit = useCan("send-messages");
  const isAdmin = useCan("edit-settings");
  const searchParams = useSearchParams();
  const members = useMembers();

  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [items, setItems] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AppointmentItem | null>(null);
  const [defaultStart, setDefaultStart] = useState<Date | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const myId = useAuth().user?.id ?? null;

  const range = useMemo(() => {
    if (view === "day") return { from: anchor, days: 1 };
    if (view === "list") return { from: anchor, days: 31 };
    return { from: startOfWeek(anchor, { weekStartsOn: 1 }), days: 7 };
  }, [view, anchor]);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams({
          from: range.from.toISOString(),
          to: addDays(range.from, range.days).toISOString(),
        });
        const res = await fetch(`/api/appointments?${params}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error);
        setItems(data.appointments ?? []);
      } catch {
        if (!quiet) toast.error(t("loadFailed"));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [range, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh quietly every minute so online bookings appear.
  useEffect(() => {
    const id = setInterval(() => void load(true), 60_000);
    return () => clearInterval(id);
  }, [load]);

  // ?appointment=<id> (from a notification): jump to it and open it.
  const focusId = searchParams.get("appointment");
  useEffect(() => {
    if (!focusId) return;
    createClient()
      .from("appointments")
      .select("*, contact:contacts(id, name, phone), deal:deals(id, title)")
      .eq("id", focusId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        const a = data as AppointmentItem;
        setAnchor(startOfDay(new Date(a.starts_at)));
        setEditing(a);
        setDialogOpen(true);
      });
  }, [focusId]);

  const shown = useMemo(
    () => items.filter((a) => !onlyMine || a.staff_id === myId),
    [items, onlyMine, myId],
  );

  function openNew(day?: Date) {
    if (!canEdit) return;
    let start: Date | null = null;
    if (day) {
      start = new Date(day);
      start.setHours(10, 0, 0, 0);
      if (isSameDay(day, new Date()) && start.getTime() < Date.now()) start = null;
    }
    setEditing(null);
    setDefaultStart(start);
    setDialogOpen(true);
  }

  function openItem(a: AppointmentItem) {
    setEditing(a);
    setDialogOpen(true);
  }

  function move(dir: -1 | 1) {
    const step = view === "day" ? 1 : view === "week" ? 7 : 31;
    setAnchor((d) => addDays(d, dir * step));
  }

  const days = Array.from({ length: view === "list" ? 0 : range.days }, (_, i) => addDays(range.from, i));
  const label =
    view === "day"
      ? format(anchor, "EEEE, d MMMM yyyy")
      : view === "week"
        ? t("timeRange", { from: format(range.from, "d MMM"), to: format(addDays(range.from, 6), "d MMM yyyy") })
        : t("timeRange", { from: format(range.from, "d MMM"), to: format(addDays(range.from, 30), "d MMM yyyy") });
  const today = new Date();

  return (
    <div className="flex h-full flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-xl font-semibold">
          <CalendarDays className="size-5 text-primary" />
          {t("heading")}
        </h1>
        {isAdmin && (
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            <Globe className="mr-1 size-4" />
            {t("bookingPage")}
          </Button>
        )}
        {canEdit && (
          <Button size="sm" onClick={() => openNew()}>
            <Plus className="mr-1 size-4" />
            {t("newAppointment")}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="size-8" onClick={() => move(-1)} aria-label={t("previous")}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAnchor(startOfDay(new Date()))}>
            {t("today")}
          </Button>
          <Button variant="outline" size="icon" className="size-8" onClick={() => move(1)} aria-label={t("next")}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <span className="text-sm font-medium">{label}</span>
        <div className="ml-auto flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
            {t("onlyMine")}
          </label>
          <div className="flex rounded-md border border-border p-0.5">
            {(["day", "week", "list"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded px-2.5 py-1 text-xs ${view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              >
                {t(`views.${v}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : view === "list" ? (
        <div className="space-y-4">
          {shown.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">{t("nothingInRange")}</p>}
          {groupByDay(shown).map(([key, list]) => (
            <div key={key} className="space-y-1.5">
              <h2 className="text-sm font-semibold text-muted-foreground">{format(new Date(list[0].starts_at), "EEEE, d MMMM")}</h2>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((a) => (
                  <AppointmentCard key={a.id} a={a} members={members} onClick={() => openItem(a)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={`grid flex-1 gap-2 ${view === "week" ? "md:grid-cols-7" : ""}`}>
          {days.map((day) => {
            const list = shown.filter((a) => isSameDay(new Date(a.starts_at), day));
            const isToday = isSameDay(day, today);
            return (
              <div key={day.toISOString()} className={`flex min-h-24 flex-col rounded-lg border p-2 ${isToday ? "border-primary/60 bg-primary/5" : "border-border"}`}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className={`text-xs font-semibold ${isToday ? "text-primary" : "text-muted-foreground"}`}>
                    {format(day, view === "day" ? "EEEE d MMM" : "EEE d")}
                  </span>
                  {canEdit && (
                    <button type="button" onClick={() => openNew(day)} className="rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label={t("addOnDay")}>
                      <Plus className="size-3.5" />
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {list.map((a) => (
                    <AppointmentCard key={a.id} a={a} members={members} onClick={() => openItem(a)} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AppointmentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        appointment={editing}
        defaultStart={defaultStart}
        members={members}
        onSaved={() => void load(true)}
      />
      {isAdmin && <BookingSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} members={members} />}
    </div>
  );
}

function groupByDay(list: AppointmentItem[]): [string, AppointmentItem[]][] {
  const map = new Map<string, AppointmentItem[]>();
  for (const a of list) {
    const key = format(new Date(a.starts_at), "yyyy-MM-dd");
    map.set(key, [...(map.get(key) ?? []), a]);
  }
  return [...map.entries()];
}
