"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Loader2, Trash2, X } from "lucide-react";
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
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { canJoin, cleanMeetLink } from "@/lib/appointments/meet-link";
import type { Member } from "@/components/tasks/task-dialog";

import { JoinLink, MeetLinkField } from "./meet-link-field";

export type AppointmentStatus = "booked" | "done" | "no_show" | "cancelled";

export interface AppointmentItem {
  id: string;
  title: string;
  notes: string;
  starts_at: string;
  ends_at: string;
  contact_id: string | null;
  deal_id: string | null;
  staff_id: string | null;
  location: string;
  meet_link: string;
  status: AppointmentStatus;
  source: "staff" | "booking_page";
  customer_name: string;
  customer_phone: string;
  whatsapp_updates: boolean;
  confirm_sent_at: string | null;
  last_message_error: string | null;
  contact?: { id: string; name: string | null; phone: string | null } | null;
  deal?: { id: string; title: string } | null;
}

type ContactOption = { id: string; name: string | null; phone: string | null };
type DealOption = { id: string; title: string; contact_id: string | null };

const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

export const STATUS_STYLE: Record<AppointmentStatus, string> = {
  booked: "border-l-primary",
  done: "border-l-emerald-500 opacity-70",
  no_show: "border-l-amber-500 opacity-70",
  cancelled: "border-l-muted-foreground line-through opacity-50",
};

export function AppointmentDialog({
  open,
  onOpenChange,
  appointment,
  defaultStart,
  fixedContact,
  fixedDeal,
  members,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointment: AppointmentItem | null;
  /** For a new one: when it starts (browser time). */
  defaultStart?: Date | null;
  fixedContact?: ContactOption | null;
  fixedDeal?: DealOption | null;
  members: Member[];
  onSaved: () => void;
}) {
  const t = useTranslations("Calendar");
  const { user } = useAuth();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [duration, setDuration] = useState(30);
  const [staff, setStaff] = useState("");
  const [contact, setContact] = useState<ContactOption | null>(null);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ContactOption[]>([]);
  const searchSeq = useRef(0);
  const [dealId, setDealId] = useState("");
  const [deals, setDeals] = useState<DealOption[]>([]);
  const [location, setLocation] = useState("");
  const [meetLink, setMeetLink] = useState("");
  const [notes, setNotes] = useState("");
  const [whatsapp, setWhatsapp] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Fill the form each time it opens (prop driven reset).
  useEffect(() => {
    if (!open) return;
    const a = appointment;
    const start = a ? new Date(a.starts_at) : defaultStart ?? nextHalfHour();
    setTitle(a?.title ?? "");
    setDate(format(start, "yyyy-MM-dd"));
    setTime(format(start, "HH:mm"));
    setDuration(a ? Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000) : 30);
    setStaff(a ? a.staff_id ?? "" : user?.id ?? "");
    setContact(fixedContact ?? a?.contact ?? null);
    setDealId(fixedDeal?.id ?? a?.deal_id ?? "");
    setLocation(a?.location ?? "");
    setMeetLink(a?.meet_link ?? "");
    setNotes(a?.notes ?? "");
    setWhatsapp(a?.whatsapp_updates ?? true);
    setSearch("");
    setResults([]);
    setConfirmDelete(false);
  }, [open, appointment, defaultStart, fixedContact, fixedDeal, user?.id]);

  const contactKey = contact?.id ?? null;
  useEffect(() => {
    if (!open || fixedDeal) return;
    let cancelled = false;
    let q = createClient().from("deals").select("id, title, contact_id").order("updated_at", { ascending: false }).limit(50);
    if (contactKey) q = q.eq("contact_id", contactKey);
    q.then(({ data }) => {
      if (!cancelled) setDeals((data ?? []) as DealOption[]);
    });
    return () => {
      cancelled = true;
    };
  }, [open, fixedDeal, contactKey]);

  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) return;
    const seq = ++searchSeq.current;
    const h = setTimeout(async () => {
      const safe = term.replace(/[,()*\\%_]/g, " ");
      const { data } = await createClient()
        .from("contacts")
        .select("id, name, phone")
        .or(`name.ilike.%${safe}%,phone.ilike.%${safe}%`)
        .limit(8);
      if (seq === searchSeq.current) setResults((data ?? []) as ContactOption[]);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  async function save(extra?: { status: AppointmentStatus }) {
    const start = new Date(`${date}T${time}`);
    if (Number.isNaN(start.getTime())) {
      toast.error(t("pickTime"));
      return;
    }
    const autoTitle = contact ? t("meetingWith", { name: contact.name || contact.phone || "" }) : "";
    const finalTitle = title.trim() || autoTitle;
    if (!finalTitle) {
      toast.error(t("needTitle"));
      return;
    }
    setSaving(true);
    try {
      const body: Record<string, unknown> = extra ?? {
        title: finalTitle,
        starts_at: start.toISOString(),
        ends_at: new Date(start.getTime() + duration * 60_000).toISOString(),
        staff_id: staff || null,
        contact_id: contact?.id ?? null,
        deal_id: dealId || null,
        location,
        meet_link: cleanMeetLink(meetLink),
        notes,
        whatsapp_updates: whatsapp,
      };
      const res = await fetch(appointment ? `/api/appointments/${appointment.id}` : "/api/appointments", {
        method: appointment ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("saveFailed"));
        return;
      }
      toast.success(extra ? t("statusSaved") : appointment ? t("updated") : t("created"));
      if (data.whatsapp === "sent") toast.success(t("whatsappSent"));
      onSaved();
      onOpenChange(false);
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!appointment) return;
    setSaving(true);
    const res = await fetch(`/api/appointments/${appointment.id}`, { method: "DELETE" });
    setSaving(false);
    if (!res.ok) {
      toast.error(t("deleteFailed"));
      return;
    }
    toast.success(t("deleted"));
    onSaved();
    onOpenChange(false);
  }

  const startMs = new Date(`${date}T${time}`).getTime();
  const staffMember = members.find((m) => m.user_id === staff);
  const staffName = staffMember?.full_name || staffMember?.email || "";
  const field = "h-9 w-full rounded-md border border-border bg-muted px-2 text-sm";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className=" overflow-y-auto bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{appointment ? t("editAppointment") : t("newAppointment")}</DialogTitle>
        </DialogHeader>

        {appointment && (
          <div className="flex flex-wrap items-center gap-1.5">
            {canJoin(appointment) && <JoinLink href={appointment.meet_link} className="order-last ml-auto" />}
            {(["booked", "done", "no_show", "cancelled"] as const).map((s) => (
              <button
                key={s}
                type="button"
                disabled={saving || appointment.status === s}
                onClick={() => void save({ status: s })}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${
                  appointment.status === s
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:bg-muted"
                }`}
              >
                {t(`status.${s}`)}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="appt-title">{t("title")}</Label>
            <Input
              id="appt-title"
              value={title}
              maxLength={200}
              placeholder={t("titlePlaceholder")}
              onChange={(e) => setTitle(e.target.value)}
              className="bg-muted"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="col-span-2 space-y-2 sm:col-span-1">
              <Label htmlFor="appt-date">{t("date")}</Label>
              <Input id="appt-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="bg-muted" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="appt-time">{t("time")}</Label>
              <Input id="appt-time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} className="bg-muted" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="appt-duration">{t("duration")}</Label>
              <select id="appt-duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))} className={field}>
                {[...new Set([...DURATIONS, duration])].sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? t("minutes", { n: m }) : t("hours", { n: m / 60 })}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="appt-contact">{t("customer")}</Label>
            {contact ? (
              <div className="flex items-center justify-between rounded-md border border-border bg-muted px-3 py-2 text-sm">
                <span className="truncate">{contact.name || contact.phone}</span>
                {!fixedContact && !fixedDeal && (
                  <button
                    type="button"
                    onClick={() => {
                      setContact(null);
                      setDealId("");
                    }}
                    aria-label={t("removeCustomer")}
                  >
                    <X className="size-4 text-muted-foreground" />
                  </button>
                )}
              </div>
            ) : (
              <div className="relative">
                <Input
                  id="appt-contact"
                  value={search}
                  placeholder={t("searchCustomer")}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    if (e.target.value.trim().length < 2) setResults([]);
                  }}
                  className="bg-muted"
                />
                {results.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full rounded-md border border-border bg-popover shadow-md">
                    {results.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setContact(c);
                          setSearch("");
                          setResults([]);
                        }}
                      >
                        {c.name || c.phone}
                        {c.name && c.phone ? <span className="ml-2 text-xs text-muted-foreground">{c.phone}</span> : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="appt-deal">{t("deal")}</Label>
            {fixedDeal ? (
              <div className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{fixedDeal.title}</div>
            ) : (
              <select id="appt-deal" value={dealId} onChange={(e) => setDealId(e.target.value)} className={field}>
                <option value="">{t("noDeal")}</option>
                {appointment?.deal && !deals.some((d) => d.id === appointment.deal!.id) && (
                  <option value={appointment.deal.id}>{appointment.deal.title}</option>
                )}
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="appt-staff">{t("staff")}</Label>
            <select id="appt-staff" value={staff} onChange={(e) => setStaff(e.target.value)} className={field}>
              <option value="">{t("anyone")}</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name || m.email}
                  {m.user_id === user?.id ? ` (${t("me")})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="appt-location">{t("place")}</Label>
            <Input
              id="appt-location"
              value={location}
              maxLength={300}
              placeholder={t("placePlaceholder")}
              onChange={(e) => setLocation(e.target.value)}
              className="bg-muted"
            />
          </div>

          <MeetLinkField
            value={meetLink}
            onChange={setMeetLink}
            staffId={staff}
            staffName={staffName}
            myId={user?.id ?? null}
            appointmentId={appointment?.id ?? null}
            start={startMs}
            end={startMs + duration * 60_000}
            confirmed={appointment?.confirm_sent_at && appointment.status === "booked" ? { link: appointment.meet_link } : null}
          />

          <div className="space-y-2">
            <Label htmlFor="appt-notes">{t("notes")}</Label>
            <Textarea id="appt-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} className="bg-muted" />
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} className="mt-0.5" />
            <span>
              {t("whatsappUpdates")}
              <span className="block text-xs text-muted-foreground">{t("whatsappHint")}</span>
            </span>
          </label>

          {appointment?.last_message_error && (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
              {t("lastMessageError", { reason: appointment.last_message_error })}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {appointment ? (
            confirmDelete ? (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>
                  {t("keep")}
                </Button>
                <Button variant="destructive" size="sm" disabled={saving} onClick={() => void remove()}>
                  {t("confirmDelete")}
                </Button>
              </div>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="mr-1 size-4" />
                {t("delete")}
              </Button>
            )
          ) : (
            <span />
          )}
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function nextHalfHour(): Date {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return d;
}
